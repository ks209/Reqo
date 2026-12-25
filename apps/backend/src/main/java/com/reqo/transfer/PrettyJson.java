package com.reqo.transfer;

import tools.jackson.core.util.DefaultIndenter;
import tools.jackson.core.util.DefaultPrettyPrinter;
import tools.jackson.databind.json.JsonMapper;

/** Indented JSON with \n line ends on every system, so files diff the same in git everywhere. */
final class PrettyJson {

    private static final DefaultPrettyPrinter PRINTER = new DefaultPrettyPrinter()
            .withObjectIndenter(new DefaultIndenter("  ", "\n"))
            .withArrayIndenter(new DefaultIndenter("  ", "\n"));

    private PrettyJson() {}

    static String write(JsonMapper json, Object value) {
        return json.writer().with(PRINTER).writeValueAsString(value);
    }
}
