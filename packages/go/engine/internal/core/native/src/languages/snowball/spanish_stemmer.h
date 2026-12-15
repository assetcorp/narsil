#ifdef __cplusplus
extern "C" {
#endif

extern struct SN_env * spanish_create_env(void);
#define spanish_close_env SN_delete_env

extern int spanish_stem(struct SN_env * z);

#ifdef __cplusplus
}
#endif
