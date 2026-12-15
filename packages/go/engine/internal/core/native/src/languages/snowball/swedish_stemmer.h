#ifdef __cplusplus
extern "C" {
#endif

extern struct SN_env * swedish_create_env(void);
#define swedish_close_env SN_delete_env

extern int swedish_stem(struct SN_env * z);

#ifdef __cplusplus
}
#endif
