#ifdef __cplusplus
extern "C" {
#endif

extern struct SN_env * czech_create_env(void);
#define czech_close_env SN_delete_env

extern int czech_stem(struct SN_env * z);

#ifdef __cplusplus
}
#endif
