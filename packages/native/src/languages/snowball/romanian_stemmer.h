#ifdef __cplusplus
extern "C" {
#endif

extern struct SN_env * romanian_create_env(void);
#define romanian_close_env SN_delete_env

extern int romanian_stem(struct SN_env * z);

#ifdef __cplusplus
}
#endif
