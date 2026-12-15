#ifdef __cplusplus
extern "C" {
#endif

extern struct SN_env * greek_create_env(void);
#define greek_close_env SN_delete_env

extern int greek_stem(struct SN_env * z);

#ifdef __cplusplus
}
#endif
