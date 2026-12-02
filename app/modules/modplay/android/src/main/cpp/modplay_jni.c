// JNI bridge: expo.modules.modplay.Native -> modplay_core.h
#include <jni.h>
#include <stdlib.h>
#include "modplay_core.h"

#define FN(name) Java_expo_modules_modplay_Native_##name
#define P(x) ((const MpPlayer *)(intptr_t)(x))

static jstring take(JNIEnv *env, char *s) {
  if (!s) return NULL;
  jstring r = (*env)->NewStringUTF(env, s);
  mp_string_free(s);
  return r;
}

JNIEXPORT jlong JNICALL FN(load)(JNIEnv *env, jclass c, jbyteArray data, jint rate, jint sep) {
  (void)c;
  jsize n = (*env)->GetArrayLength(env, data);
  jbyte *b = (*env)->GetByteArrayElements(env, data, NULL);
  MpPlayer *p = mp_load((const uint8_t *)b, (size_t)n, (uint32_t)rate, (uint32_t)sep);
  (*env)->ReleaseByteArrayElements(env, data, b, JNI_ABORT);
  return (jlong)(intptr_t)p;
}
JNIEXPORT jstring JNICALL FN(lastError)(JNIEnv *env, jclass c) { (void)c; return (*env)->NewStringUTF(env, mp_last_error()); }
JNIEXPORT void JNICALL FN(free)(JNIEnv *env, jclass c, jlong p) { (void)env; (void)c; mp_free((MpPlayer *)(intptr_t)p); }

JNIEXPORT jint JNICALL FN(render)(JNIEnv *env, jclass c, jlong p, jfloatArray out, jint frames) {
  (void)c;
  jfloat *o = (*env)->GetPrimitiveArrayCritical(env, out, NULL);
  uint32_t n = mp_render(P(p), o, (uint32_t)frames);
  (*env)->ReleasePrimitiveArrayCritical(env, out, o, 0);
  return (jint)n;
}
JNIEXPORT void JNICALL FN(setLoop)(JNIEnv *env, jclass c, jlong p, jboolean on) { (void)env; (void)c; mp_set_loop(P(p), on ? 1 : 0); }
JNIEXPORT jboolean JNICALL FN(ended)(JNIEnv *env, jclass c, jlong p) { (void)env; (void)c; return mp_ended(P(p)) != 0; }
JNIEXPORT void JNICALL FN(playFrom)(JNIEnv *env, jclass c, jlong p, jint order) { (void)env; (void)c; mp_play_from(P(p), order); }

JNIEXPORT jstring JNICALL FN(infoJson)(JNIEnv *env, jclass c, jlong p) { (void)c; return take(env, mp_info_json(P(p))); }
JNIEXPORT jstring JNICALL FN(statusJson)(JNIEnv *env, jclass c, jlong p) { (void)c; return take(env, mp_status_json(P(p))); }
JNIEXPORT jstring JNICALL FN(rowsJson)(JNIEnv *env, jclass c, jlong p, jint pattern, jint first, jint count, jboolean vol) {
  (void)c;
  return take(env, mp_rows_json(P(p), pattern, first, count, vol ? 1 : 0));
}

JNIEXPORT jint JNICALL FN(vu)(JNIEnv *env, jclass c, jlong p, jfloatArray out) {
  (void)c;
  jsize n = (*env)->GetArrayLength(env, out);
  jfloat *o = (*env)->GetFloatArrayElements(env, out, NULL);
  uint32_t got = mp_vu(P(p), o, (uint32_t)n);
  (*env)->ReleaseFloatArrayElements(env, out, o, 0);
  return (jint)got;
}
JNIEXPORT jint JNICALL FN(scopes)(JNIEnv *env, jclass c, jlong p, jintArray chans, jfloatArray out) {
  (void)c;
  jsize n = (*env)->GetArrayLength(env, chans);
  jint *ch = (*env)->GetIntArrayElements(env, chans, NULL);
  jfloat *o = (*env)->GetFloatArrayElements(env, out, NULL);
  uint32_t got = mp_scopes(P(p), (const uint32_t *)ch, (uint32_t)n, o);
  (*env)->ReleaseFloatArrayElements(env, out, o, 0);
  (*env)->ReleaseIntArrayElements(env, chans, ch, JNI_ABORT);
  return (jint)got;
}
JNIEXPORT void JNICALL FN(setMuted)(JNIEnv *env, jclass c, jlong p, jint ch, jboolean on) { (void)env; (void)c; mp_set_muted(P(p), (uint32_t)ch, on ? 1 : 0); }
JNIEXPORT jboolean JNICALL FN(isMuted)(JNIEnv *env, jclass c, jlong p, jint ch) { (void)env; (void)c; return mp_is_muted(P(p), (uint32_t)ch) != 0; }

/* export (Export.kt) */
#define X(x) ((MpExport *)(intptr_t)(x))
JNIEXPORT jlong JNICALL FN(exportBegin)(JNIEnv *env, jclass c, jbyteArray data, jint rate, jint sep, jfloat fade, jfloat maxs) {
  (void)c;
  jsize n = (*env)->GetArrayLength(env, data);
  jbyte *b = (*env)->GetByteArrayElements(env, data, NULL);
  MpExport *e = mp_export_begin((const uint8_t *)b, (size_t)n, (uint32_t)rate, (uint32_t)sep, fade, maxs);
  (*env)->ReleaseByteArrayElements(env, data, b, JNI_ABORT);
  return (jlong)(intptr_t)e;
}
JNIEXPORT jlong JNICALL FN(exportFrames)(JNIEnv *env, jclass c, jlong e) { (void)env; (void)c; return (jlong)mp_export_frames(X(e)); }
JNIEXPORT jint JNICALL FN(exportNext)(JNIEnv *env, jclass c, jlong e, jfloatArray out, jint frames) {
  (void)c;
  jfloat *o = (*env)->GetFloatArrayElements(env, out, NULL);
  uint32_t n = mp_export_next(X(e), o, (uint32_t)frames);
  (*env)->ReleaseFloatArrayElements(env, out, o, 0);
  return (jint)n;
}
JNIEXPORT void JNICALL FN(exportFree)(JNIEnv *env, jclass c, jlong e) { (void)env; (void)c; mp_export_free(X(e)); }
