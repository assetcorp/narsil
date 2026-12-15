#ifdef __cplusplus
extern "C" {
#endif

extern struct SN_env * hungarian_create_env(void);
#define hungarian_close_env SN_delete_env

extern int hungarian_stem(struct SN_env * z);

#ifdef __cplusplus
}
#endif
