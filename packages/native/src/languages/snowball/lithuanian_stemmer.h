#ifdef __cplusplus
extern "C" {
#endif

extern struct SN_env * lithuanian_create_env(void);
#define lithuanian_close_env SN_delete_env

extern int lithuanian_stem(struct SN_env * z);

#ifdef __cplusplus
}
#endif
