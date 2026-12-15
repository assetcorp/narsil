#ifdef __cplusplus
extern "C" {
#endif

extern struct SN_env * irish_create_env(void);
#define irish_close_env SN_delete_env

extern int irish_stem(struct SN_env * z);

#ifdef __cplusplus
}
#endif
