#ifdef __cplusplus
extern "C" {
#endif

extern struct SN_env * indonesian_create_env(void);
#define indonesian_close_env SN_delete_env

extern int indonesian_stem(struct SN_env * z);

#ifdef __cplusplus
}
#endif
