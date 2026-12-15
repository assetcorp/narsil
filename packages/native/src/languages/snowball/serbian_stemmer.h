#ifdef __cplusplus
extern "C" {
#endif

extern struct SN_env * serbian_create_env(void);
#define serbian_close_env SN_delete_env

extern int serbian_stem(struct SN_env * z);

#ifdef __cplusplus
}
#endif
