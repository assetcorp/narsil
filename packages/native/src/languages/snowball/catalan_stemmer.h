#ifdef __cplusplus
extern "C" {
#endif

extern struct SN_env * catalan_create_env(void);
#define catalan_close_env SN_delete_env

extern int catalan_stem(struct SN_env * z);

#ifdef __cplusplus
}
#endif
