#ifdef __cplusplus
extern "C" {
#endif

extern struct SN_env * english_create_env(void);
#define english_close_env SN_delete_env

extern int english_stem(struct SN_env * z);

#ifdef __cplusplus
}
#endif
