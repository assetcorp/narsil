#ifdef __cplusplus
extern "C" {
#endif

extern struct SN_env * portuguese_create_env(void);
#define portuguese_close_env SN_delete_env

extern int portuguese_stem(struct SN_env * z);

#ifdef __cplusplus
}
#endif
