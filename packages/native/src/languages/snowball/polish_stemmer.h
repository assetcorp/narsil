#ifdef __cplusplus
extern "C" {
#endif

extern struct SN_env * polish_create_env(void);
#define polish_close_env SN_delete_env

extern int polish_stem(struct SN_env * z);

#ifdef __cplusplus
}
#endif
