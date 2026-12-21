// Android app for "Nhà kính thông minh": the web app in a frame (plan/PLAN.md "Mở rộng").
pluginManagement {
    repositories {
        google()
        mavenCentral()
        gradlePluginPortal()
    }
}
dependencyResolutionManagement {
    repositoriesMode.set(RepositoriesMode.FAIL_ON_PROJECT_REPOS)
    repositories {
        google()
        mavenCentral()
    }
}
rootProject.name = "nha-kinh-android"
include(":app")
