package com.reqo.check;

import static org.assertj.core.api.Assertions.assertThat;

import com.reqo.request.send.SendResult;
import java.util.List;
import org.junit.jupiter.api.Test;

class ResponseChecksTest {

    private static final SendResult.Response RESPONSE = new SendResult.Response(200, "OK",
            List.of(new SendResult.Header("Content-Type", "application/json")), "application/json",
            "{\"id\":\"ord_42\",\"count\":3,\"price\":9.5,\"tags\":[\"a\",\"b\"],\"user\":{\"name\":\"Ann\"},\"none\":null,"
                    + "\"text\":\"5\"}",
            false, 100, 12);

    private static CheckResult check(String path, Operator operator, String expected) {
        return ResponseChecks.evaluate(RESPONSE, List.of(new Check(Source.BODY, path, operator, expected)), t -> t)
                .getFirst();
    }

    @Test
    void comparesTextPatternsTypesAndLengths() {
        assertThat(check("$.id", Operator.MATCHES, "^ord_[0-9]+$").passed()).isTrue();
        assertThat(check("$.id", Operator.MATCHES, "^usr_").passed()).isFalse();
        assertThat(check("$.id", Operator.NOT_CONTAINS, "usr").passed()).isTrue();
        assertThat(check("$.missing", Operator.NOT_EXISTS, "").passed()).isTrue();
        assertThat(check("$.id", Operator.NOT_EXISTS, "").passed()).isFalse();

        assertThat(check("$.count", Operator.IS_TYPE, "integer").passed()).isTrue();
        assertThat(check("$.price", Operator.IS_TYPE, "integer").passed()).isFalse();
        assertThat(check("$.price", Operator.IS_TYPE, "number").passed()).isTrue();
        // A number written as text is text.
        CheckResult text = check("$.text", Operator.IS_TYPE, "number");
        assertThat(text.passed()).isFalse();
        assertThat(text.actual()).isEqualTo("string");
        assertThat(check("$.none", Operator.IS_TYPE, "null").passed()).isTrue();
        assertThat(check("$.user", Operator.IS_TYPE, "object").passed()).isTrue();

        assertThat(check("$.tags", Operator.LENGTH_EQUALS, "2").passed()).isTrue();
        assertThat(check("$.id", Operator.LENGTH_GREATER_THAN, "5").passed()).isTrue();
        assertThat(check("$.user", Operator.LENGTH_LESS_THAN, "1").passed()).isFalse();
        assertThat(check("$.tags", Operator.LENGTH_EQUALS, "2").actual()).isEqualTo("2");
    }

    @Test
    void checksABodyAgainstASchema() {
        String schema = """
                {"type":"object","required":["id","count"],"properties":{
                  "id":{"type":"string","pattern":"^ord_"},
                  "count":{"type":"integer","minimum":1},
                  "tags":{"type":"array","items":{"type":"string"},"maxItems":5},
                  "user":{"type":"object","properties":{"name":{"enum":["Ann","Bo"]}},"additionalProperties":false}}}""";
        CheckResult fits = check("", Operator.MATCHES_SCHEMA, schema);
        assertThat(fits.passed()).isTrue();
        assertThat(fits.description()).isEqualTo("Body matches the schema");

        CheckResult breaks = check("", Operator.MATCHES_SCHEMA, "{\"required\":[\"total\"]}");
        assertThat(breaks.passed()).isFalse();
        assertThat(breaks.actual()).isEqualTo("$ has no total.");
        assertThat(check("$.user", Operator.MATCHES_SCHEMA, "{\"properties\":{\"name\":{\"maxLength\":2}}}").actual())
                .isEqualTo("$.name has 3 characters, more than 2.");
        assertThat(check("$.count", Operator.MATCHES_SCHEMA, "{\"oneOf\":[{\"type\":\"integer\"},{\"type\":\"number\"}]}")
                .actual()).isEqualTo("$ fits 2 of oneOf, not exactly 1.");
    }

    @Test
    void explainsExpectedValuesThatCannotWork() {
        assertThat(check("$.id", Operator.MATCHES, "(").description()).contains("not a valid regular expression");
        assertThat(check("$.id", Operator.IS_TYPE, "text").description()).contains("Use one of string, number");
        assertThat(check("$.id", Operator.MATCHES_SCHEMA, "[1]").description()).contains("as a JSON object");
        assertThat(check("$.id", Operator.LENGTH_EQUALS, "x").passed()).isFalse();
    }

    @Test
    void stopsARegularExpressionThatRunsTooLong() {
        long started = System.nanoTime();
        assertThat(ResponseChecks.compare("a".repeat(40) + "!", Operator.MATCHES, "^(a+)+$")).isFalse();
        assertThat(ResponseChecks.compare("a".repeat(50_000) + "!", Operator.MATCHES, "^(a|aa)+$")).isFalse();
        assertThat((System.nanoTime() - started) / 1_000_000).isLessThan(5_000);
    }
}
