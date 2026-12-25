package com.reqo.inspector;

import java.nio.ByteBuffer;
import java.nio.CharBuffer;
import java.nio.charset.Charset;
import java.nio.charset.CharsetDecoder;
import java.nio.charset.CoderResult;
import java.nio.charset.CodingErrorAction;
import java.nio.charset.StandardCharsets;
import okhttp3.Headers;
import okhttp3.MediaType;
import okio.Buffer;

/** A copy of the beginning of a body, made while the app sends or reads it. */
final class CapturedBody {

    static final int MAX_BYTES = 256 * 1024;

    private final MediaType type;
    private final boolean encoded;
    private final Buffer copy = new Buffer();
    private long size;

    CapturedBody(MediaType type, Headers headers) {
        this.type = type;
        String encoding = headers.get("Content-Encoding");
        // OkHttp has undone its own compression here. Anything left was chosen by the app, and is not text.
        this.encoded = encoding != null && !encoding.equalsIgnoreCase("identity");
    }

    /** Adds the bytes at a position of {@code source}, and leaves them there. */
    synchronized void add(Buffer source, long offset, long byteCount) {
        long room = Math.min(byteCount, MAX_BYTES - copy.size());
        if (room > 0) {
            source.copyTo(copy, offset, room);
        }
        size += byteCount;
    }

    synchronized void add(byte[] source, int offset, int byteCount) {
        long room = Math.min(byteCount, MAX_BYTES - copy.size());
        if (room > 0) {
            copy.write(source, offset, (int) room);
        }
        size += byteCount;
    }

    /** Starts again, because OkHttp repeats the request. */
    synchronized void reset() {
        copy.clear();
        size = 0;
    }

    synchronized void writeTo(Json json) {
        json.beginObject();
        json.field("contentType", type == null ? null : type.toString());
        String text = text();
        json.field("text", text);
        json.field("sizeBytes", size);
        json.field("truncated", size > copy.size());
        // A whole image, for Reqo to show. Newer versions of Reqo read it, and older ones leave it.
        if (text == null && !encoded && size == copy.size() && type != null && "image".equals(type.type())) {
            json.field("base64", copy.snapshot().base64());
        }
        json.endObject();
    }

    /** The body as text, or null if it is something else. */
    private String text() {
        if (encoded) {
            return null;
        }
        Charset charset = type == null ? null : type.charset();
        CharsetDecoder decoder = (charset == null ? StandardCharsets.UTF_8 : charset).newDecoder()
                .onMalformedInput(CodingErrorAction.REPORT)
                .onUnmappableCharacter(CodingErrorAction.REPORT);
        byte[] bytes = copy.clone().readByteArray();
        CharBuffer chars = CharBuffer.allocate((int) (bytes.length * (double) decoder.maxCharsPerByte()) + 1);
        // A cut can fall inside a character, so an unfinished one at the end is only an error in a complete body.
        CoderResult result = decoder.decode(ByteBuffer.wrap(bytes), chars, size == bytes.length);
        if (result.isError()) {
            return null;
        }
        ((java.nio.Buffer) chars).flip(); // The cast keeps this working on older Android versions.
        for (int i = 0; i < chars.length(); i++) {
            char c = chars.charAt(i);
            if (c < ' ' && c != '\n' && c != '\r' && c != '\t') {
                return null;
            }
        }
        return chars.toString();
    }
}
