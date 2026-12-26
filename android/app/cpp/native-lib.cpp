// JNI bridge between MainActivity and the bundled Node.js runtime (libnode.so
// from nodejs-mobile). It starts Node with the bundled server.js and returns its
// exit code when Node exits.

#include <jni.h>
#include <node.h>

#include <android/log.h>
#include <cstdlib>
#include <string>
#include <vector>

#define LOG_TAG "BeforeTubeNode"
#define LOGI(...) __android_log_print(ANDROID_LOG_INFO, LOG_TAG, __VA_ARGS__)
#define LOGE(...) __android_log_print(ANDROID_LOG_ERROR, LOG_TAG, __VA_ARGS__)

namespace {

// node::Start() may keep pointers into argv for the lifetime of the process, so
// the backing strings live in globals and are never freed.
std::vector<std::string> g_argv;

std::string toStdString(JNIEnv* env, jstring value) {
  if (value == nullptr) return std::string();
  const char* chars = env->GetStringUTFChars(value, nullptr);
  if (chars == nullptr) return std::string();
  std::string out(chars);
  env->ReleaseStringUTFChars(value, chars);
  return out;
}

}  // namespace

extern "C" JNIEXPORT jint JNICALL
Java_com_beforetube_app_MainActivity_startNode(JNIEnv* env, jobject /* thiz */,
                                               jstring jAppDir, jstring jEntryScript,
                                               jstring jDataDir, jint port) {
  const std::string appDir = toStdString(env, jAppDir);
  const std::string entry = toStdString(env, jEntryScript);
  const std::string dataDir = toStdString(env, jDataDir);
  const std::string portString = std::to_string(static_cast<int>(port));

  // Node inherits this environment. Keep every writable path inside the app's
  // private data directory and bind the server to loopback only.
  setenv("BEFORETUBE_DATA_DIR", dataDir.c_str(), 1);
  setenv("BEFORETUBE_ANDROID", "1", 1);
  setenv("HOST", "127.0.0.1", 1);
  setenv("PORT", portString.c_str(), 1);
  setenv("NODE_ENV", "production", 1);
  const std::string tmpDir = dataDir + "/tmp";
  const std::string homeDir = dataDir + "/home";
  setenv("TMPDIR", tmpDir.c_str(), 1);
  setenv("HOME", homeDir.c_str(), 1);

  g_argv.clear();
  g_argv.reserve(2);
  g_argv.emplace_back("beforetube");  // argv[0]: executable name shown by Node
  g_argv.emplace_back(entry);         // argv[1]: script to run

  std::vector<char*> argv;
  argv.reserve(g_argv.size() + 1);
  for (auto& arg : g_argv) argv.push_back(arg.data());
  argv.push_back(nullptr);

  LOGI("Starting bundled Node.js with %s (app %s, data %s, port %s)", entry.c_str(),
       appDir.c_str(), dataDir.c_str(), portString.c_str());

  const int code = node::Start(static_cast<int>(g_argv.size()), argv.data());
  LOGI("Node exited with code %d", code);
  return code;
}
