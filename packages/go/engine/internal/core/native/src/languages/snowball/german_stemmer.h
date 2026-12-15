#ifdef __cplusplus
extern "C" {
#endif

extern struct SN_env * german_create_env(void);
#define german_close_env SN_delete_env

extern int german_stem(struct SN_env * z);

#ifdef __cplusplus
}
#endif
