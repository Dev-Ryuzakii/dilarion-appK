package com.dilarion.app.di

import com.dilarion.app.BuildConfig
import com.dilarion.app.data.api.ApiService
import dagger.Module
import dagger.Provides
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent
import okhttp3.OkHttpClient
import okhttp3.Protocol
import okhttp3.logging.HttpLoggingInterceptor
import retrofit2.Retrofit
import retrofit2.converter.gson.GsonConverterFactory
import java.util.concurrent.TimeUnit
import javax.inject.Singleton

@Module
@InstallIn(SingletonComponent::class)
object NetworkModule {

    private val BASE_URL = BuildConfig.BASE_URL

    @Provides
    @Singleton
    fun provideOkHttpClient(): OkHttpClient {
        return OkHttpClient.Builder()
            .connectTimeout(30, TimeUnit.SECONDS)
            .readTimeout(30, TimeUnit.SECONDS)
            .writeTimeout(30, TimeUnit.SECONDS)
            .pingInterval(25, TimeUnit.SECONDS)
            // Force HTTP/1.1. Against Cloudflare, OkHttp's pooled HTTP/2 connections
            // get half-closed by the edge and a reused stream fails mid-request with
            // "connection closed" / "stream was reset". OkHttp will not retry a
            // non-idempotent POST (e.g. calls/initiate), so the call died before it
            // ever reached the backend. HTTP/1.1 uses one request per connection and
            // retries cleanly on a stale pooled socket.
            .protocols(listOf(Protocol.HTTP_1_1))
            .retryOnConnectionFailure(true)
            // Lets the AI read times like "4pm" in the user's own zone.
            .addInterceptor { chain ->
                chain.proceed(chain.request().newBuilder().header("X-Timezone", java.util.TimeZone.getDefault().id).build())
            }
            // The active guest organization (X-Dilarion-Org) on authenticated calls.
            .addInterceptor(com.dilarion.app.data.org.OrgContext.interceptor())
            // Base1 Watch: reports failed requests (status >= 500, network errors).
            .addInterceptor(com.afribase.watch.WatchInterceptor())
            // BODY logging writes tokens and message payloads to logcat, so
            // only debug builds get it.
            .addInterceptor(
                HttpLoggingInterceptor().apply {
                    level = if (BuildConfig.DEBUG) HttpLoggingInterceptor.Level.BODY else HttpLoggingInterceptor.Level.NONE
                }
            )
            .build()
    }

    @Provides
    @Singleton
    fun provideRetrofit(okHttpClient: OkHttpClient): Retrofit {
        return Retrofit.Builder()
            .baseUrl(BASE_URL)
            .client(okHttpClient)
            .addConverterFactory(GsonConverterFactory.create())
            .build()
    }

    @Provides
    @Singleton
    fun provideApiService(retrofit: Retrofit): ApiService {
        return retrofit.create(ApiService::class.java)
    }

    @Provides
    @Singleton
    fun provideLoginApprovalApi(retrofit: Retrofit): com.dilarion.app.data.api.LoginApprovalApi {
        return retrofit.create(com.dilarion.app.data.api.LoginApprovalApi::class.java)
    }
}
