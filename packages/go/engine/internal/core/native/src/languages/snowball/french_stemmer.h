#ifdef __cplusplus
extern "C" {
#endif

extern struct SN_env * french_create_env(void);
#define french_close_env SN_delete_env

extern int french_stem(struct SN_env * z);

#ifdef __cplusplus
}
#endif
