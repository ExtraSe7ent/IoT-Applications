import java.util.Properties

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

// Khóa ký APK: file riêng, KHÔNG đưa lên Git. Mất khóa này thì bản mới không cài đè lên bản cũ được.
val sign = Properties().apply { rootProject.file("keystore.properties").takeIf { it.exists() }?.inputStream()?.use { load(it) } }

android {
    namespace = "vn.nhakinh.app"
    compileSdk = 35

    defaultConfig {
        applicationId = "vn.nhakinh.app"
        minSdk = 26      // Android 8.0 trở lên
        targetSdk = 34
        versionCode = 1
        versionName = "1.0"
        // Địa chỉ server. Đổi tên miền thì sửa ở đây rồi build lại.
        buildConfigField("String", "SERVER_URL", "\"https://nhakinh.zorse-alkaid.ts.net\"")
    }
    signingConfigs {
        if (sign.isNotEmpty()) create("release") {
            storeFile = rootProject.file(sign.getProperty("storeFile"))
            storePassword = sign.getProperty("storePassword")
            keyAlias = sign.getProperty("keyAlias")
            keyPassword = sign.getProperty("storePassword")
        }
    }
    buildTypes {
        // Bản thử: nối tới server giả trên laptop, cài song song với bản thật
        debug {
            applicationIdSuffix = ".thu"
            buildConfigField("String", "SERVER_URL", "\"http://localhost:5182\"")
        }
        release { signingConfig = signingConfigs.findByName("release") }
    }
    buildFeatures { buildConfig = true }
    compileOptions { sourceCompatibility = JavaVersion.VERSION_17; targetCompatibility = JavaVersion.VERSION_17 }
    kotlinOptions { jvmTarget = "17" }
    testOptions { unitTests.isIncludeAndroidResources = true }
}

dependencies {
    testImplementation("junit:junit:4.13.2")
    testImplementation("org.robolectric:robolectric:4.14.1")
}
