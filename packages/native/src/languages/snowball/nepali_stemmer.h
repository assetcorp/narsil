#ifdef __cplusplus
extern "C" {
#endif

extern struct SN_env * nepali_create_env(void);
#define nepali_close_env SN_delete_env

extern int nepali_stem(struct SN_env * z);

#ifdef __cplusplus
}
#endif
