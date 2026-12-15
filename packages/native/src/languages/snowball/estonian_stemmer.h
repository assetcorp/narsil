#ifdef __cplusplus
extern "C" {
#endif

extern struct SN_env * estonian_create_env(void);
#define estonian_close_env SN_delete_env

extern int estonian_stem(struct SN_env * z);

#ifdef __cplusplus
}
#endif
