package com.reqo.inspector;

import io.grpc.CallOptions;
import io.grpc.Channel;
import io.grpc.ClientCall;
import io.grpc.ClientInterceptor;
import io.grpc.MethodDescriptor;

/** Captures gRPC calls, for apps that use gRPC. It needs {@code io.grpc:grpc-api}, which such apps have. */
public final class ReqoGrpc {

    private ReqoGrpc() {}

    /**
     * An interceptor to add to a channel, with {@code ManagedChannelBuilder.intercept}. It sends the calls to the
     * computers this phone was paired with, like {@link Reqo#interceptor(String, boolean)}, and never changes a call.
     *
     * @param appName how Reqo names this app
     * @param enabled whether to capture, normally {@code BuildConfig.DEBUG}. When false, it does nothing at all.
     */
    public static ClientInterceptor interceptor(String appName, boolean enabled) {
        return enabled ? new GrpcCapture(Reqo.paired(appName)) : PassThrough.INSTANCE;
    }

    /** Like {@link #interceptor(String, boolean)}, capturing only when the app is debuggable, as debug builds are. */
    public static ClientInterceptor interceptor(String appName) {
        return interceptor(appName, Reqo.isDebuggable());
    }

    private static final class PassThrough implements ClientInterceptor {

        static final PassThrough INSTANCE = new PassThrough();

        @Override
        public <Q, R> ClientCall<Q, R> interceptCall(MethodDescriptor<Q, R> method, CallOptions options, Channel next) {
            return next.newCall(method, options);
        }
    }
}
