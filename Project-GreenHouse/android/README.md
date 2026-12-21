# App Android Nhà kính

App viết bằng Kotlin, cài từ file `NhaKinh.apk`, chạy trên Android 8.0 trở lên.

## Các phần

| File | Việc |
|---|---|
| `app/src/main/java/vn/nhakinh/app/MainActivity.kt` | Màn hình: mở giao diện `/app/` trên server, xin quyền thông báo, nút Back, màn báo mất mạng |
| `app/src/main/java/vn/nhakinh/app/WatchService.kt` | Chạy nền: giữ kết nối tới server, nhận cảnh báo và hiện thông báo; tự nối lại và báo bù phần đã lỡ |
| `app/src/main/AndroidManifest.xml` | Khai báo với Android: quyền, màn hình, dịch vụ nền |
| `app/build.gradle.kts` | Phiên bản và địa chỉ server (`SERVER_URL`) |
| `app/src/test/` | 6 test tự động |

Ba màn hình nằm ở `server/public/app/`. Khi nào báo do server quyết định, ở `server/src/alerts.js`.

## Build lại

Cần JDK 17 và Android SDK 35. Trên máy này cả hai nằm ở `D:\DevData\android`. Mở Git Bash tại thư mục `android`:

```bash
source /d/DevData/android/env.sh
./gradlew :app:testDebugUnitTest     # chạy test
./gradlew :app:assembleRelease       # ra app/build/outputs/apk/release/app-release.apk
```

Mỗi lần phát hành bản mới phải tăng `versionCode` trong `app/build.gradle.kts`.

**Giữ kỹ `nhakinh.jks` và `keystore.properties`**: đây là khóa ký APK, không đưa lên Git. Mất khóa thì bản mới không cài đè lên bản cũ được, phải gỡ app rồi cài lại.
