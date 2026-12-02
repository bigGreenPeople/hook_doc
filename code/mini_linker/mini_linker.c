#define _GNU_SOURCE
#include "mini_linker.h"

#include <dlfcn.h>
#include <errno.h>
#include <fcntl.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/mman.h>
#include <sys/stat.h>
#include <unistd.h>

// 兼容较老 NDK 头文件中尚未定义 DT_RELR 常量的情况
#ifndef DT_RELR
#define DT_RELR    36
#define DT_RELRSZ  35
#define DT_RELRENT 37
#endif

#ifndef R_AARCH64_ABS64
#define R_AARCH64_ABS64     257
#define R_AARCH64_GLOB_DAT  1025
#define R_AARCH64_JUMP_SLOT 1026
#define R_AARCH64_RELATIVE  1027
#endif

static size_t g_page_size = 0;

static MiniHookEntry g_hooks[MINI_MAX_HOOKS];
static size_t        g_hook_count = 0;

int mini_register_hook(const char *symbol_name, void *replacement, void **orig_out) {
    if (!symbol_name || !replacement || g_hook_count >= MINI_MAX_HOOKS) return -1;
    g_hooks[g_hook_count].symbol_name = symbol_name;
    g_hooks[g_hook_count].replacement = replacement;
    g_hooks[g_hook_count].orig_out    = orig_out;
    g_hook_count++;
    return 0;
}

void mini_clear_hooks(void) {
    g_hook_count = 0;
}

static size_t get_page_size(void) {
    if (g_page_size == 0) {
        long ps = sysconf(_SC_PAGESIZE); // 兼容 4KB 与 Android 15 的 16KB 页！
        g_page_size = (ps > 0) ? (size_t)ps : 4096;
    }
    return g_page_size;
}

static inline uintptr_t page_start(uintptr_t addr) {
    return addr & ~(get_page_size() - 1);
}

static inline uintptr_t page_end(uintptr_t addr) {
    size_t ps = get_page_size();
    return (addr + ps - 1) & ~(ps - 1);
}

static int pflags_to_prot(uint32_t p_flags) {
    int prot = 0;
    if (p_flags & PF_R) prot |= PROT_READ;
    if (p_flags & PF_W) prot |= PROT_WRITE;
    if (p_flags & PF_X) prot |= PROT_EXEC;
    return prot;
}

// ============================================================
// Step 1: 校验 ELF Header 与 Program Header Table 边界
// ============================================================
static int verify_elf(const uint8_t *buf, size_t size,
                      const Elf64_Ehdr **out_ehdr,
                      const Elf64_Phdr **out_phdr) {
    if (!buf || size < sizeof(Elf64_Ehdr)) return -1;

    const Elf64_Ehdr *ehdr = (const Elf64_Ehdr *)buf;
    if (memcmp(ehdr->e_ident, ELFMAG, SELFMAG) != 0) return -1;       // \x7fELF
    if (ehdr->e_ident[EI_CLASS] != ELFCLASS64) return -1;             // 64-bit
    if (ehdr->e_ident[EI_DATA] != ELFDATA2LSB) return -1;             // Little-Endian
    if (ehdr->e_type != ET_DYN) return -1;                            // 共享库 .so
    if (ehdr->e_machine != EM_AARCH64) return -1;                     // ARM64
    if (ehdr->e_phoff == 0 || ehdr->e_phnum == 0) return -1;
    if (ehdr->e_phentsize != sizeof(Elf64_Phdr)) return -1;
    if (ehdr->e_phoff + (size_t)ehdr->e_phnum * sizeof(Elf64_Phdr) > size) return -1;

    *out_ehdr = ehdr;
    *out_phdr = (const Elf64_Phdr *)(buf + ehdr->e_phoff);
    return 0;
}

// 计算所有 PT_LOAD 段展开后的总连续虚拟跨度 (对应 AOSP phdr_table_get_load_size)
static size_t calc_load_size(const Elf64_Phdr *phdr, size_t phnum, uintptr_t *out_min_vaddr) {
    uintptr_t min_vaddr = UINTPTR_MAX;
    uintptr_t max_vaddr = 0;
    int found = 0;

    for (size_t i = 0; i < phnum; i++) {
        if (phdr[i].p_type != PT_LOAD) continue; // 严格按 p_type 过滤，绝不硬编码下标！
        found = 1;
        if (phdr[i].p_vaddr < min_vaddr) min_vaddr = phdr[i].p_vaddr;
        uintptr_t seg_end = phdr[i].p_vaddr + phdr[i].p_memsz;
        if (seg_end > max_vaddr) max_vaddr = seg_end;
    }
    if (!found) return 0;

    min_vaddr = page_start(min_vaddr);
    max_vaddr = page_end(max_vaddr);
    if (out_min_vaddr) *out_min_vaddr = min_vaddr;
    return max_vaddr - min_vaddr;
}

// ============================================================
// Step 2: ASLR 圈地 + 纯内存匿名映射 PT_LOAD + .bss 清零
// ============================================================
static int map_segments(MiniModule *mod, const uint8_t *buf, size_t size,
                        const Elf64_Ehdr *ehdr, const Elf64_Phdr *phdr) {
    uintptr_t min_vaddr = 0;
    size_t load_size = calc_load_size(phdr, ehdr->e_phnum, &min_vaddr);
    if (load_size == 0) return -1;

    // 2.1 先用 PROT_NONE 一次性圈出连续虚拟地址槽，确保段间相对偏移 100% 不变
    void *base = mmap(NULL, load_size, PROT_NONE,
                      MAP_PRIVATE | MAP_ANONYMOUS, -1, 0);
    if (base == MAP_FAILED) return -1;

    mod->map_base  = base;
    mod->map_size  = load_size;
    mod->load_bias = (uintptr_t)base - min_vaddr;

    // 2.2 遍历 Program Header Table，只处理 p_type == PT_LOAD
    for (size_t i = 0; i < ehdr->e_phnum; i++) {
        if (phdr[i].p_type != PT_LOAD) continue;

        uintptr_t seg_start = page_start(mod->load_bias + phdr[i].p_vaddr);
        uintptr_t seg_end   = page_end(mod->load_bias + phdr[i].p_vaddr + phdr[i].p_memsz);
        size_t    seg_len   = seg_end - seg_start;

        // 映射期间统一先给 RW-（便于 memcpy 写入与后续重定位填空；第 5 步再按 p_flags + RELRO 设最终权限！）
        // 匿名映射出来的物理页由内核保证全 0，因此 p_memsz > p_filesz 的 .bss 区间天然清零！
        void *seg_mem = mmap((void *)seg_start, seg_len,
                             PROT_READ | PROT_WRITE,
                             MAP_PRIVATE | MAP_ANONYMOUS | MAP_FIXED, -1, 0);
        if (seg_mem == MAP_FAILED) return -1;

        if (phdr[i].p_filesz > 0) {
            if (phdr[i].p_offset + phdr[i].p_filesz > size) return -1;
            memcpy((void *)(mod->load_bias + phdr[i].p_vaddr),
                   buf + phdr[i].p_offset,
                   phdr[i].p_filesz);
        }
    }

    // 记录已进入内存的 Program Header 位置（包在 PT_LOAD #0 中）
    mod->phdr  = (Elf64_Phdr *)(mod->load_bias + ehdr->e_phoff);
    mod->phnum = ehdr->e_phnum;
    return 0;
}

// ============================================================
// Step 3: 顺 PT_DYNAMIC 解析 .dynamic 并加载 DT_NEEDED 依赖库
// ============================================================
static void parse_gnu_hash(MiniModule *mod, uintptr_t gnu_hash_addr) {
    uint32_t *hdr = (uint32_t *)gnu_hash_addr;
    mod->gnu_nbucket     = hdr[0];
    mod->gnu_symoffset   = hdr[1];
    mod->gnu_bloom_size  = hdr[2];
    mod->gnu_bloom_shift = hdr[3];
    mod->gnu_bloom       = (uint64_t *)(hdr + 4);
    mod->gnu_buckets     = (uint32_t *)(mod->gnu_bloom + mod->gnu_bloom_size);
    mod->gnu_chain       = mod->gnu_buckets + mod->gnu_nbucket;

    // 从 .gnu.hash 推算 .dynsym 符号总数（备用线性扫描时可用）
    uint32_t max_sym = 0;
    for (uint32_t i = 0; i < mod->gnu_nbucket; i++) {
        if (mod->gnu_buckets[i] > max_sym) max_sym = mod->gnu_buckets[i];
    }
    if (max_sym >= mod->gnu_symoffset) {
        while ((mod->gnu_chain[max_sym - mod->gnu_symoffset] & 1u) == 0) {
            max_sym++;
        }
        mod->sym_count = max_sym + 1;
    }
}

static int parse_dynamic_and_deps(MiniModule *mod) {
    // 3.1 遍历 Program Header Table 找到 PT_DYNAMIC
    for (size_t i = 0; i < mod->phnum; i++) {
        if (mod->phdr[i].p_type == PT_DYNAMIC) {
            mod->dynamic = (Elf64_Dyn *)(mod->load_bias + mod->phdr[i].p_vaddr);
            break;
        }
    }
    if (!mod->dynamic) return -1;

    // 3.2 第一遍扫 .dynamic：收齐所有动态表的内存地址与大小
    size_t plt_relasz = 0, rela_sz = 0, relr_sz = 0;
    size_t init_sz = 0, fini_sz = 0;
    uintptr_t gnu_hash_addr = 0, sysv_hash_addr = 0;

    for (Elf64_Dyn *d = mod->dynamic; d->d_tag != DT_NULL; d++) {
        switch (d->d_tag) {
            case DT_SYMTAB:       mod->dynsym     = (Elf64_Sym  *)(mod->load_bias + d->d_un.d_ptr); break;
            case DT_STRTAB:       mod->dynstr     = (const char *)(mod->load_bias + d->d_un.d_ptr); break;
            case DT_JMPREL:       mod->rela_plt   = (Elf64_Rela *)(mod->load_bias + d->d_un.d_ptr); break;
            case DT_PLTRELSZ:     plt_relasz      = d->d_un.d_val;                                  break;
            case DT_RELA:         mod->rela_dyn   = (Elf64_Rela *)(mod->load_bias + d->d_un.d_ptr); break;
            case DT_RELASZ:       rela_sz         = d->d_un.d_val;                                  break;
            case DT_RELR:         mod->relr       = (uint64_t   *)(mod->load_bias + d->d_un.d_ptr); break;
            case DT_RELRSZ:       relr_sz         = d->d_un.d_val;                                  break;
            case DT_INIT:         mod->init_func  = (void (*)(void))(mod->load_bias + d->d_un.d_ptr); break;
            case DT_INIT_ARRAY:   mod->init_array = (void (**)(void))(mod->load_bias + d->d_un.d_ptr); break;
            case DT_INIT_ARRAYSZ: init_sz         = d->d_un.d_val;                                  break;
            case DT_FINI_ARRAY:   mod->fini_array = (void (**)(void))(mod->load_bias + d->d_un.d_ptr); break;
            case DT_FINI_ARRAYSZ: fini_sz         = d->d_un.d_val;                                  break;
            case DT_GNU_HASH:     gnu_hash_addr   = mod->load_bias + d->d_un.d_ptr;                 break;
            case DT_HASH:         sysv_hash_addr  = mod->load_bias + d->d_un.d_ptr;                 break;
        }
    }
    if (!mod->dynsym || !mod->dynstr) return -1;

    mod->rela_plt_count   = plt_relasz / sizeof(Elf64_Rela);
    mod->rela_dyn_count   = rela_sz / sizeof(Elf64_Rela);
    mod->relr_count       = relr_sz / sizeof(uint64_t);
    mod->init_array_count = init_sz / sizeof(void *);
    mod->fini_array_count = fini_sz / sizeof(void *);

    if (gnu_hash_addr) {
        parse_gnu_hash(mod, gnu_hash_addr);
    } else if (sysv_hash_addr) {
        uint32_t *sysv = (uint32_t *)sysv_hash_addr;
        mod->sym_count = sysv[1]; // nchain 即 .dynsym 条目数
    }

    // 3.3 第二遍扫 .dynamic：按 DT_NEEDED 加载合法系统依赖库（如 libc.so / liblog.so）
    for (Elf64_Dyn *d = mod->dynamic; d->d_tag != DT_NULL; d++) {
        if (d->d_tag != DT_NEEDED) continue;
        if (mod->dep_count >= MINI_MAX_DEPS) return -1;
        const char *dep_name = mod->dynstr + d->d_un.d_val;
        void *handle = dlopen(dep_name, RTLD_NOW | RTLD_GLOBAL);
        if (!handle) {
            fprintf(stderr, "[mini_linker] failed to load dep %s: %s\n", dep_name, dlerror());
            return -1;
        }
        mod->deps[mod->dep_count++] = handle;
    }
    return 0;
}

// ============================================================
// Step 4: 重定位引擎 (.relr.dyn + .rela.dyn + .rela.plt)
// ============================================================
static uintptr_t resolve_symbol(const MiniModule *mod, uint32_t sym_idx) {
    const Elf64_Sym *sym = &mod->dynsym[sym_idx];
    const char *name = mod->dynstr + sym->st_name;

    // 4.1 若符号在本库内已定义（如 g_base），直接算 load_bias + st_value
    if (sym->st_shndx != SHN_UNDEF) {
        return mod->load_bias + sym->st_value;
    }

    // 4.2 先查出外部符号的真实地址（按 DT_NEEDED 顺序查依赖库，再兜底 RTLD_DEFAULT）
    uintptr_t real_addr = 0;
    for (size_t i = 0; i < mod->dep_count; i++) {
        void *addr = dlsym(mod->deps[i], name);
        if (addr) { real_addr = (uintptr_t)addr; break; }
    }
    if (real_addr == 0) {
        void *fallback = dlsym(RTLD_DEFAULT, name);
        if (fallback) real_addr = (uintptr_t)fallback;
    }

    // ★ 彩蛋：重定位期顺手劫持外部符号！出生填 .got 时直接换包，紧接着照常锁 RELRO！
    for (size_t i = 0; i < g_hook_count; i++) {
        if (strcmp(g_hooks[i].symbol_name, name) == 0) {
            if (g_hooks[i].orig_out) *g_hooks[i].orig_out = (void *)real_addr;
            return (uintptr_t)g_hooks[i].replacement;
        }
    }

    if (real_addr != 0) return real_addr;

    // 弱符号未定义允许返回 0
    if (ELF64_ST_BIND(sym->st_info) == STB_WEAK) return 0;

    fprintf(stderr, "[mini_linker] unresolved symbol: %s\n", name);
    return 0;
}

// 处理 NDK r25+ 默认开启的 DT_RELR 压缩相对重定位（极其关键！）
static void apply_relr(const MiniModule *mod) {
    if (!mod->relr || mod->relr_count == 0) return;

    uintptr_t *where = NULL;
    for (size_t i = 0; i < mod->relr_count; i++) {
        uint64_t entry = mod->relr[i];
        if ((entry & 1u) == 0) {
            // 偶数项：直接给出下一个待修正指针的相对偏移
            where = (uintptr_t *)(mod->load_bias + entry);
            *where++ += mod->load_bias;
        } else {
            // 奇数项：高 63 位是位图，每一位对应接下来连续 63 个 8 字节槽位
            for (int bit = 1; bit < 64; bit++) {
                if ((entry >> bit) & 1u) {
                    where[bit - 1] += mod->load_bias;
                }
            }
            where += 63;
        }
    }
}

static int apply_rela_table(const MiniModule *mod, const Elf64_Rela *table, size_t count) {
    for (size_t i = 0; i < count; i++) {
        uint32_t type    = ELF64_R_TYPE(table[i].r_info);
        uint32_t sym_idx = ELF64_R_SYM(table[i].r_info);
        uintptr_t *target = (uintptr_t *)(mod->load_bias + table[i].r_offset);

        switch (type) {
            case R_AARCH64_RELATIVE:
                // 本库内部绝对指针：无需查符号，直接 load_bias + r_addend
                *target = mod->load_bias + table[i].r_addend;
                break;

            case R_AARCH64_GLOB_DAT:
            case R_AARCH64_JUMP_SLOT: {
                // 填 .got 槽（全局变量 / 外部函数）
                uintptr_t sym_addr = resolve_symbol(mod, sym_idx);
                if (sym_addr == 0 && ELF64_ST_BIND(mod->dynsym[sym_idx].st_info) != STB_WEAK) {
                    return -1;
                }
                *target = sym_addr + table[i].r_addend;
                break;
            }

            case R_AARCH64_ABS64: {
                // 64 位绝对地址指针（直接改 .data 等处的指针变量）
                uintptr_t sym_addr = resolve_symbol(mod, sym_idx);
                if (sym_addr == 0 && ELF64_ST_BIND(mod->dynsym[sym_idx].st_info) != STB_WEAK) {
                    return -1;
                }
                *target = sym_addr + table[i].r_addend;
                break;
            }

            default:
                fprintf(stderr, "[mini_linker] unsupported reloc type: %u\n", type);
                return -1;
        }
    }
    return 0;
}

static int apply_relocations(const MiniModule *mod) {
    apply_relr(mod);
    if (apply_rela_table(mod, mod->rela_dyn, mod->rela_dyn_count) != 0) return -1;
    if (apply_rela_table(mod, mod->rela_plt, mod->rela_plt_count) != 0) return -1;
    return 0;
}

// ============================================================
// Step 5: 恢复各段真实权限 + 刷 ARM64 I-Cache + 锁 RELRO + 跑构造
// ============================================================
static int protect_and_init(const MiniModule *mod) {
    // 5.1 按每个 PT_LOAD 声明的 p_flags 恢复精确权限（如 .text 从 RW- 变为 R-X）
    for (size_t i = 0; i < mod->phnum; i++) {
        if (mod->phdr[i].p_type != PT_LOAD) continue;

        uintptr_t start = page_start(mod->load_bias + mod->phdr[i].p_vaddr);
        uintptr_t end   = page_end(mod->load_bias + mod->phdr[i].p_vaddr + mod->phdr[i].p_memsz);
        int prot = pflags_to_prot(mod->phdr[i].p_flags);

        if (mprotect((void *)start, end - start, prot) != 0) return -1;

        // ★ ARM64 铁律：通过 memcpy 写入了机器码，切为可执行后必须刷指令缓存！
        if (prot & PROT_EXEC) {
            __builtin___clear_cache((char *)start, (char *)end);
        }
    }

    // 5.2 按 PT_GNU_RELRO 将 .init_array / .dynamic / .got 彻底锁死为只读 R--
    for (size_t i = 0; i < mod->phnum; i++) {
        if (mod->phdr[i].p_type != PT_GNU_RELRO) continue;
        uintptr_t start = page_start(mod->load_bias + mod->phdr[i].p_vaddr);
        uintptr_t end   = page_end(mod->load_bias + mod->phdr[i].p_vaddr + mod->phdr[i].p_memsz);
        if (mprotect((void *)start, end - start, PROT_READ) != 0) return -1;
    }

    // 5.3 调用构造函数（先旧式 DT_INIT，再 .init_array）
    if (mod->init_func) {
        mod->init_func();
    }
    for (size_t i = 0; i < mod->init_array_count; i++) {
        uintptr_t fn = (uintptr_t)mod->init_array[i];
        if (fn != 0 && fn != (uintptr_t)-1) {
            mod->init_array[i]();
        }
    }
    return 0;
}

// ============================================================
// 对外主入口：mini_dlopen_from_memory / mini_dlopen_file
// ============================================================
MiniModule *mini_dlopen_from_memory(const uint8_t *elf_buf, size_t elf_size) {
    const Elf64_Ehdr *ehdr = NULL;
    const Elf64_Phdr *phdr = NULL;
    if (verify_elf(elf_buf, elf_size, &ehdr, &phdr) != 0) return NULL;

    MiniModule *mod = (MiniModule *)calloc(1, sizeof(MiniModule));
    if (!mod) return NULL;

    if (map_segments(mod, elf_buf, elf_size, ehdr, phdr) != 0 ||
        parse_dynamic_and_deps(mod) != 0 ||
        apply_relocations(mod) != 0 ||
        protect_and_init(mod) != 0) {
        mini_dlclose(mod);
        return NULL;
    }
    return mod;
}

MiniModule *mini_dlopen_file(const char *path) {
    int fd = open(path, O_RDONLY);
    if (fd < 0) return NULL;

    struct stat st;
    if (fstat(fd, &st) != 0 || st.st_size <= 0) {
        close(fd);
        return NULL;
    }

    uint8_t *buf = (uint8_t *)malloc((size_t)st.st_size);
    if (!buf) {
        close(fd);
        return NULL;
    }

    ssize_t total = 0;
    while (total < st.st_size) {
        ssize_t n = read(fd, buf + total, (size_t)(st.st_size - total));
        if (n <= 0) {
            free(buf);
            close(fd);
            return NULL;
        }
        total += n;
    }
    close(fd);

    // 读完立即释放磁盘缓冲区，目标库从此只活在匿名内存页里！
    MiniModule *mod = mini_dlopen_from_memory(buf, (size_t)st.st_size);
    free(buf);
    return mod;
}

// ============================================================
// Step 6: 自己实现 mini_dlsym（优先走 .gnu.hash，备选线性扫描）
// ============================================================
static uint32_t gnu_hash_str(const char *s) {
    uint32_t h = 5381;
    for (const unsigned char *p = (const unsigned char *)s; *p; p++) {
        h = (h << 5) + h + *p;
    }
    return h;
}

void *mini_dlsym(const MiniModule *mod, const char *symbol_name) {
    if (!mod || !symbol_name || !mod->dynsym || !mod->dynstr) return NULL;

    // 6.1 优先走 O(1) 的 .gnu.hash 哈希桶查找（与 AOSP linker64 一致）
    if (mod->gnu_nbucket > 0 && mod->gnu_buckets && mod->gnu_chain) {
        uint32_t h = gnu_hash_str(symbol_name);
        uint32_t idx = mod->gnu_buckets[h % mod->gnu_nbucket];
        if (idx >= mod->gnu_symoffset) {
            for (;;) {
                const Elf64_Sym *sym = &mod->dynsym[idx];
                uint32_t chain_val = mod->gnu_chain[idx - mod->gnu_symoffset];
                if (((chain_val ^ h) & ~1u) == 0) {
                    if (sym->st_shndx != SHN_UNDEF &&
                        strcmp(mod->dynstr + sym->st_name, symbol_name) == 0) {
                        return (void *)(mod->load_bias + sym->st_value);
                    }
                }
                if (chain_val & 1u) break; // 最低位为 1 表示当前桶链结束
                idx++;
            }
        }
        return NULL;
    }

    // 6.2 兜底线性扫描 .dynsym
    for (size_t i = 0; i < mod->sym_count; i++) {
        const Elf64_Sym *sym = &mod->dynsym[i];
        if (sym->st_shndx != SHN_UNDEF &&
            strcmp(mod->dynstr + sym->st_name, symbol_name) == 0) {
            return (void *)(mod->load_bias + sym->st_value);
        }
    }
    return NULL;
}

void mini_dlclose(MiniModule *mod) {
    if (!mod) return;

    // 逆序执行 .fini_array 析构函数
    if (mod->fini_array) {
        for (size_t i = mod->fini_array_count; i > 0; i--) {
            uintptr_t fn = (uintptr_t)mod->fini_array[i - 1];
            if (fn != 0 && fn != (uintptr_t)-1) {
                mod->fini_array[i - 1]();
            }
        }
    }
    for (size_t i = 0; i < mod->dep_count; i++) {
        if (mod->deps[i]) dlclose(mod->deps[i]);
    }
    if (mod->map_base && mod->map_size > 0) {
        munmap(mod->map_base, mod->map_size);
    }
    free(mod);
}
