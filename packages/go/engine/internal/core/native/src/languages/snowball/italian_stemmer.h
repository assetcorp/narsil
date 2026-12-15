#ifdef __cplusplus
extern "C" {
#endif

extern struct SN_env * italian_create_env(void);
#define italian_close_env SN_delete_env

extern int italian_stem(struct SN_env * z);

#ifdef __cplusplus
}
#endif
