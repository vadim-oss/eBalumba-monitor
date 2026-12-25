import java.util.Properties

plugins {
    id("com.android.application")
    // The Flutter Gradle Plugin must be applied after the Android Gradle
    // plugin. It applies the Kotlin Gradle plugin itself, because
    // gradle.properties turns AGP's built-in Kotlin off.
    id("dev.flutter.flutter-gradle-plugin")
}

// Release signing comes from android/key.properties (git-ignored):
// storeFile, storePassword, keyAlias, keyPassword. A release build without
// the file fails (see the task graph check below) unless the environment
// variable EBALUMBA_DEBUG_SIGNED_RELEASE=true asks for a debug-signed
// release for local testing.
val keyProperties = Properties().apply {
    val file = rootProject.file("key.properties")
    if (file.exists()) {
        file.inputStream().use { load(it) }
    }
}
val hasReleaseKey = keyProperties.getProperty("storeFile") != null
val debugSignedRelease =
    providers.environmentVariable("EBALUMBA_DEBUG_SIGNED_RELEASE").orNull == "true"

android {
    namespace = "com.ebalumba.ebalumba_front"
    compileSdk = flutter.compileSdkVersion
    ndkVersion = flutter.ndkVersion

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
        isCoreLibraryDesugaringEnabled = true
    }

    defaultConfig {
        applicationId = "com.ebalumba.ebalumba_front"
        minSdk = flutter.minSdkVersion
        targetSdk = flutter.targetSdkVersion
        // Version code and name come from pubspec.yaml.
        versionCode = flutter.versionCode
        versionName = flutter.versionName
    }

    signingConfigs {
        if (hasReleaseKey) {
            create("release") {
                storeFile = rootProject.file(keyProperties.getProperty("storeFile"))
                storePassword = keyProperties.getProperty("storePassword")
                keyAlias = keyProperties.getProperty("keyAlias")
                keyPassword = keyProperties.getProperty("keyPassword")
            }
        }
    }

    buildTypes {
        release {
            signingConfig = if (hasReleaseKey) {
                signingConfigs.getByName("release")
            } else {
                signingConfigs.getByName("debug")
            }
        }
    }
}

gradle.taskGraph.whenReady {
    val releaseTask = Regex("^(assemble|bundle|package)Release$")
    val buildsRelease = allTasks.any {
        it.project == project && releaseTask.matches(it.name)
    }
    if (buildsRelease && !hasReleaseKey) {
        if (!debugSignedRelease) {
            throw GradleException(
                "Release signing is not configured: create android/key.properties " +
                    "(storeFile, storePassword, keyAlias, keyPassword; see " +
                    "ebalumba-front/README.md), or set " +
                    "EBALUMBA_DEBUG_SIGNED_RELEASE=true for a debug-signed local release build.",
            )
        }
        logger.warn("Warning: release build signed with the debug key (EBALUMBA_DEBUG_SIGNED_RELEASE=true).")
    }
}

kotlin {
    compilerOptions {
        jvmTarget = org.jetbrains.kotlin.gradle.dsl.JvmTarget.JVM_17
    }
}

flutter {
    source = "../.."
}

dependencies {
    coreLibraryDesugaring("com.android.tools:desugar_jdk_libs:2.1.5")
    // Travel mode: fused location in TravelLocationService (same version as geolocator_android).
    implementation("com.google.android.gms:play-services-location:21.2.0")
    // Travel mode watchdog (TravelWatchdogWorker).
    implementation("androidx.work:work-runtime-ktx:2.10.1")
}
