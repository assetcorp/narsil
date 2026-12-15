#ifdef __cplusplus
extern "C" {
#endif

extern struct SN_env * russian_create_env(void);
#define russian_close_env SN_delete_env

extern int russian_stem(struct SN_env * z);

#ifdef __cplusplus
}
#endif
