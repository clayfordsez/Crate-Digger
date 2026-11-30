plugins {
    id("com.android.application")
}

// Release signing is optional: CI supplies a keystore via environment variables
// (see .github/workflows/android.yml). Without them the APK is debug-signed.
val ksPath: String? = System.getenv("CD_KEYSTORE_PATH")

android {
    namespace = "com.cratedigger.widget"
    compileSdk = 36

    defaultConfig {
        applicationId = "com.cratedigger.widget"
        minSdk = 26
        targetSdk = 36
        versionCode = (System.getenv("CD_VERSION_CODE") ?: "1").toInt()
        versionName = System.getenv("CD_VERSION_NAME") ?: "0.2.0"
    }

    signingConfigs {
        if (ksPath != null) {
            create("release") {
                storeFile = file(ksPath)
                storePassword = System.getenv("CD_KEYSTORE_PASSWORD")
                keyAlias = System.getenv("CD_KEY_ALIAS") ?: "cratedigger"
                keyPassword = System.getenv("CD_KEY_PASSWORD") ?: System.getenv("CD_KEYSTORE_PASSWORD")
            }
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            signingConfig = if (ksPath != null) signingConfigs.getByName("release") else signingConfigs.getByName("debug")
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    lint {
        abortOnError = true
        warningsAsErrors = false
    }
}

dependencies {
    testImplementation("junit:junit:4.13.2")
    testImplementation("org.json:json:20260814")
}
