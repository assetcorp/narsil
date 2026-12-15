#ifdef __cplusplus
extern "C" {
#endif

extern struct SN_env * basque_create_env(void);
#define basque_close_env SN_delete_env

extern int basque_stem(struct SN_env * z);

#ifdef __cplusplus
}
#endif
