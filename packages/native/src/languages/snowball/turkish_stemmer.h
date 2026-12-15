#ifdef __cplusplus
extern "C" {
#endif

extern struct SN_env * turkish_create_env(void);
#define turkish_close_env SN_delete_env

extern int turkish_stem(struct SN_env * z);

#ifdef __cplusplus
}
#endif
