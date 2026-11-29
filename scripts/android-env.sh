# Source this file to use the Android development toolchain. Prefer the SDK
# already installed in ~/Android/Sdk, while keeping writable build caches and
# AVD data in the ignored project-local .android-toolchain/ directory.

_NCC_ANDROID_ROOT="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
_NCC_TOOLCHAIN_HOME="$_NCC_ANDROID_ROOT/.android-toolchain"
_NCC_SDK="${ANDROID_SDK_ROOT:-${ANDROID_HOME:-$_NCC_ANDROID_ROOT/.android-toolchain/sdk}}"

if [ ! -x "$_NCC_SDK/platform-tools/adb" ]; then
  for _NCC_CANDIDATE in "$HOME/Android/Sdk" "$HOME/Android/android-sdk"; do
    if [ -x "$_NCC_CANDIDATE/platform-tools/adb" ]; then
      _NCC_SDK="$_NCC_CANDIDATE"
      break
    fi
  done
fi

if [ ! -x "$_NCC_SDK/platform-tools/adb" ]; then
  echo "Android SDK platform-tools not found. Install the SDK or set ANDROID_SDK_ROOT." >&2
  return 1 2>/dev/null || exit 1
fi

if [ -z "${JAVA_HOME:-}" ] || [ ! -x "$JAVA_HOME/bin/java" ]; then
  _NCC_JAVA="$(command -v java 2>/dev/null || true)"
  if [ -n "$_NCC_JAVA" ]; then
    if command -v mise >/dev/null 2>&1; then
      _NCC_JAVA="$(mise which java 2>/dev/null || printf '%s' "$_NCC_JAVA")"
    fi
    _NCC_JAVA="$(readlink -f "$_NCC_JAVA")"
    JAVA_HOME="$(dirname "$(dirname "$_NCC_JAVA")")"
  fi
fi
if [ -z "${JAVA_HOME:-}" ] || [ ! -x "$JAVA_HOME/bin/java" ]; then
  echo "Java 21 was not found. Install Temurin 21 or set JAVA_HOME." >&2
  return 1 2>/dev/null || exit 1
fi

export ANDROID_HOME="$_NCC_SDK"
export ANDROID_SDK_ROOT="$ANDROID_HOME"
export JAVA_HOME
export ANDROID_NDK_HOME="$ANDROID_SDK_ROOT/ndk/27.2.12479018"
export NDK_HOME="$ANDROID_NDK_HOME"
export ANDROID_USER_HOME="$_NCC_TOOLCHAIN_HOME/android-user"
export ANDROID_EMULATOR_HOME="$ANDROID_USER_HOME"
export ANDROID_AVD_HOME="$ANDROID_USER_HOME/avd"
export GRADLE_USER_HOME="$_NCC_TOOLCHAIN_HOME/gradle"
export CARGO_HOME="${CARGO_HOME:-$HOME/.cargo}"
export PATH="$CARGO_HOME/bin:$ANDROID_SDK_ROOT/cmdline-tools/latest/bin:$ANDROID_SDK_ROOT/platform-tools:$ANDROID_SDK_ROOT/emulator:$JAVA_HOME/bin:$PATH"

unset _NCC_ANDROID_ROOT _NCC_TOOLCHAIN_HOME _NCC_SDK _NCC_CANDIDATE _NCC_JAVA
