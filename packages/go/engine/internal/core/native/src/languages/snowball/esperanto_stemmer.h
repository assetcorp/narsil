#ifdef __cplusplus
extern "C" {
#endif

extern struct SN_env * esperanto_create_env(void);
#define esperanto_close_env SN_delete_env

extern int esperanto_stem(struct SN_env * z);

#ifdef __cplusplus
}
#endif
