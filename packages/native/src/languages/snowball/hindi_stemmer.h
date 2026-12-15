#ifdef __cplusplus
extern "C" {
#endif

extern struct SN_env * hindi_create_env(void);
#define hindi_close_env SN_delete_env

extern int hindi_stem(struct SN_env * z);

#ifdef __cplusplus
}
#endif
