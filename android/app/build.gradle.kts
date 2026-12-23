import java.util.Properties

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

val localProperties = Properties().apply {
    val file = rootProject.file("local.properties")
    if (file.exists()) file.inputStream().use { load(it) }
}

fun localConfig(name: String): String =
    localProperties.getProperty(name, providers.gradleProperty(name).orNull ?: "")

fun quoted(value: String) = "\"${value.replace("\\", "\\\\").replace("\"", "\\\"")}\""

android {
    namespace = "com.cloudpool.mobile"
    compileSdk = 35

    defaultConfig {
        applicationId = "com.cloudpool.mobile"
        minSdk = 29
        targetSdk = 35
        versionCode = localConfig("VERSION_CODE").toIntOrNull() ?: 1
        versionName = localConfig("VERSION_NAME").removePrefix("v").ifBlank { "0.1.0" }
        buildConfigField("String", "SUPABASE_URL", quoted(localConfig("SUPABASE_URL")))
        buildConfigField("String", "SUPABASE_ANON_KEY", quoted(localConfig("SUPABASE_ANON_KEY")))
        manifestPlaceholders["authCallbackScheme"] = "cloudpool"
    }

    signingConfigs {
        val keystorePath = System.getenv("CLOUDPOOL_KEYSTORE_PATH")
        if (!keystorePath.isNullOrBlank()) {
            create("release") {
                storeFile = file(keystorePath)
                storePassword = System.getenv("CLOUDPOOL_KEYSTORE_PASSWORD")
                keyAlias = System.getenv("CLOUDPOOL_KEY_ALIAS")
                keyPassword = System.getenv("CLOUDPOOL_KEY_PASSWORD")
            }
        }
    }

    buildTypes {
        release {
            signingConfig = signingConfigs.findByName("release")
        }
    }

    buildFeatures {
        buildConfig = true
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

}

kotlin {
    compilerOptions {
        jvmTarget.set(org.jetbrains.kotlin.gradle.dsl.JvmTarget.JVM_17)
    }
}

dependencies {
    implementation("androidx.core:core-ktx:1.15.0")
    implementation("androidx.activity:activity-ktx:1.10.0")
    implementation("androidx.work:work-runtime-ktx:2.10.0")
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.9.0")
    implementation("com.squareup.okhttp3:okhttp:4.12.0")
    implementation("org.json:json:20240303")
    testImplementation("junit:junit:4.13.2")
}
