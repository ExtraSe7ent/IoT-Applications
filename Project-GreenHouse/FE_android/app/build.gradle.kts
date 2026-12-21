plugins {
    id("com.android.application")
}

// The page the app opens. Default: the public link (Tailscale Funnel, CLAUDE.md). Another one for a
// build: ./gradlew assembleDebug -PserverUrl=https://… (HTTPS only: the server's cookie is Secure).
val serverUrl: String = providers.gradleProperty("serverUrl").getOrElse("https://greenhouse.fish-alnitak.ts.net/")
require(serverUrl.startsWith("https://")) { "serverUrl must start with https://" }

// Release signing key: never in the repo. Put these four in ~/.gradle/gradle.properties (outside the
// project); without them the release APK is built unsigned and only the debug APK can be installed.
val storeFilePath: String? = providers.gradleProperty("greenhouseStoreFile").orNull

android {
    namespace = "vn.greenhouse.farmhouse"
    compileSdk = 36

    defaultConfig {
        applicationId = "vn.greenhouse.farmhouse"
        minSdk = 29 // Android 10: CSV downloads to "Tải xuống" need no storage permission
        targetSdk = 36
        versionCode = 1
        versionName = "1.0.0"
        buildConfigField("String", "SERVER_URL", "\"$serverUrl\"")
    }

    buildFeatures {
        buildConfig = true
    }

    signingConfigs {
        if (storeFilePath != null) {
            create("release") {
                storeFile = file(storeFilePath)
                storePassword = providers.gradleProperty("greenhouseStorePassword").get()
                keyAlias = providers.gradleProperty("greenhouseKeyAlias").get()
                keyPassword = providers.gradleProperty("greenhouseKeyPassword").get()
            }
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            if (storeFilePath != null) signingConfig = signingConfigs.getByName("release")
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
}

dependencies {
    testImplementation("junit:junit:4.13.2")
}
