#ifdef __cplusplus
extern "C" {
#endif

extern struct SN_env * norwegian_create_env(void);
#define norwegian_close_env SN_delete_env

extern int norwegian_stem(struct SN_env * z);

#ifdef __cplusplus
}
#endif
