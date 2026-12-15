#ifdef __cplusplus
extern "C" {
#endif

extern struct SN_env * persian_create_env(void);
#define persian_close_env SN_delete_env

extern int persian_stem(struct SN_env * z);

#ifdef __cplusplus
}
#endif
