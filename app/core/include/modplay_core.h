/* modplay_core: C API of the modplay player (MOD / IT / S3M / XM), for the modplay app.
 * One MpPlayer is one loaded song. Every call locks the player, so the audio thread
 * (mp_render) and the app can use it from different threads.
 * Strings (JSON, UTF-8) are freed with mp_string_free. */
#ifndef MODPLAY_CORE_H
#define MODPLAY_CORE_H

#include <stddef.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

typedef struct MpPlayer MpPlayer;

/* Loads a song for output at `rate` Hz; stereo_separation 0..100 (%) for MODs.
   It plays from the beginning and loops until mp_set_loop(p, 0). NULL on failure. */
MpPlayer *mp_load(const uint8_t *data, size_t len, uint32_t rate, uint32_t stereo_separation);
/* the last mp_load error on this thread */
const char *mp_last_error(void);
void mp_free(MpPlayer *p);
void mp_string_free(char *s);

/* interleaved stereo float (-1..1); returns the frames before the end of the song (all of
   them unless it ended here or earlier, with mp_set_loop off) */
uint32_t mp_render(const MpPlayer *p, float *out, uint32_t frames);
/* 1 = loop (default), 0 = stop at the end of the song */
void mp_set_loop(const MpPlayer *p, int32_t on);
int32_t mp_ended(const MpPlayer *p);
void mp_play_from(const MpPlayer *p, int32_t order);

/* {"title","format","timing","channels","orders":[pattern or -1],"samples":[name],
    "volumeColumn","protracker","fileSize","rate"} */
char *mp_info_json(const MpPlayer *p);
/* {"playing","order","pattern","row","rows","speed","bpm","seconds","ended"} */
char *mp_status_json(const MpPlayer *p);
/* [[cell text per channel] per row], rows first_row .. first_row+count-1 of the pattern */
char *mp_rows_json(const MpPlayer *p, int32_t pattern, int32_t first_row, int32_t count, int32_t volume_view);

/* VU levels 0..1 for up to n channels; returns the channels written */
uint32_t mp_vu(const MpPlayer *p, float *out, uint32_t n);
/* waveforms for display: 40 points (-1..1, scaled by the volume) for each of the n channels
   in chans, into out (40 * n floats); returns the channels written */
uint32_t mp_scopes(const MpPlayer *p, const uint32_t *chans, uint32_t n, float *out);
void mp_set_muted(const MpPlayer *p, uint32_t ch, int32_t muted);
int32_t mp_is_muted(const MpPlayer *p, uint32_t ch);
uint32_t mp_num_channels(const MpPlayer *p);

#ifdef __cplusplus
}
#endif

#endif
