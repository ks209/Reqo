package com.reqo.execution;

import com.reqo.check.CheckResult;
import java.time.Instant;
import java.time.ZoneOffset;
import java.time.format.DateTimeFormatter;
import java.util.List;
import java.util.Locale;

/** A finished run as a JUnit XML report, for CI tools, or as a page to read or share. */
final class RunReports {

    /** @param name a file name to suggest */
    record Report(String name, String content) {}

    enum Format { JUNIT, HTML }

    private RunReports() {}

    static Report of(RunResponse run, Format format) {
        String base = fileName(run.workflowName()) + "-" + DateTimeFormatter.ofPattern("yyyyMMdd-HHmmss")
                .withZone(ZoneOffset.UTC).format(run.startedAt());
        return format == Format.JUNIT ? new Report(base + ".xml", junit(run)) : new Report(base + ".html", html(run));
    }

    // --- JUnit

    private static String junit(RunResponse run) {
        return junit(run.workflowName(), List.of(run));
    }

    /** Several runs in one report, such as those of a run from the command line. */
    static String junitOf(List<RunResponse> runs) {
        return junit("Reqo", runs);
    }

    /** One page for several runs. */
    static String htmlOf(List<RunResponse> runs) {
        if (runs.size() == 1) {
            return html(runs.getFirst());
        }
        StringBuilder page = new StringBuilder();
        for (RunResponse run : runs) {
            String one = html(run);
            int start = one.indexOf("<h1>");
            int end = one.indexOf("<p class=\"meta\">Made by Reqo.</p>");
            if (page.isEmpty()) {
                page.append(one, 0, start);
            }
            page.append(one, start, end);
        }
        return page.append("<p class=\"meta\">Made by Reqo.</p>\n</body></html>\n").toString()
                .replaceFirst("<title>[^<]*</title>", "<title>Reqo runs</title>");
    }

    private static String junit(String name, List<RunResponse> runs) {
        StringBuilder xml = new StringBuilder("<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n");
        int tests = 0;
        int failures = 0;
        int skipped = 0;
        long time = 0;
        for (RunResponse run : runs) {
            for (Iteration iteration : iterations(run)) {
                tests += iteration.steps().size();
                failures += count(iteration.steps(), StepResult.Status.FAILED);
                skipped += count(iteration.steps(), StepResult.Status.SKIPPED);
            }
            time += duration(run);
        }
        xml.append("<testsuites name=\"").append(xml(name)).append("\" tests=\"").append(tests)
                .append("\" failures=\"").append(failures).append("\" skipped=\"").append(skipped)
                .append("\" time=\"").append(seconds(time)).append("\">\n");
        for (RunResponse run : runs) {
            suites(run, xml);
        }
        return xml.append("</testsuites>\n").toString();
    }

    private static void suites(RunResponse run, StringBuilder xml) {
        List<Iteration> iterations = iterations(run);
        for (Iteration iteration : iterations) {
            String suite = iterations.size() == 1 ? run.workflowName()
                    : run.workflowName() + " #" + iteration.number() + data(iteration);
            xml.append("  <testsuite name=\"").append(xml(suite)).append("\" tests=\"").append(iteration.steps().size())
                    .append("\" failures=\"").append(count(iteration.steps(), StepResult.Status.FAILED))
                    .append("\" skipped=\"").append(count(iteration.steps(), StepResult.Status.SKIPPED))
                    .append("\" timestamp=\"").append(DateTimeFormatter.ISO_INSTANT.format(run.startedAt()))
                    .append("\">\n");
            for (StepResult step : iteration.steps()) {
                xml.append("    <testcase name=\"").append(xml(label(step))).append("\" classname=\"")
                        .append(xml(className(run, iteration, iterations.size()))).append("\" time=\"")
                        .append(seconds(step.durationMs() == null ? 0 : step.durationMs())).append('"');
                switch (step.status()) {
                    case FAILED -> xml.append(">\n      <failure message=\"").append(xml(text(step.message())))
                            .append("\">").append(xml(details(step))).append("</failure>\n    </testcase>\n");
                    case SKIPPED -> xml.append(">\n      <skipped message=\"").append(xml(text(step.message())))
                            .append("\"/>\n    </testcase>\n");
                    default -> xml.append("/>\n");
                }
            }
            xml.append("  </testsuite>\n");
        }
    }

    private static String className(RunResponse run, Iteration iteration, int total) {
        String base = "reqo." + run.workflowName().replaceAll("[^A-Za-z0-9]+", "_");
        return total == 1 ? base : base + ".iteration" + iteration.number();
    }

    /** What went wrong, as text: the request, its response status and the checks. */
    private static String details(StepResult step) {
        StringBuilder text = new StringBuilder(text(step.message()));
        if (step.request() != null) {
            text.append("\n").append(step.request().method()).append(' ').append(step.request().url());
        }
        if (step.response() != null) {
            text.append("\nResponse: ").append(step.response().status()).append(' ').append(text(step.response().reason()));
        }
        if (step.checks() != null) {
            for (CheckResult check : step.checks()) {
                text.append("\n").append(check.passed() ? "passed: " : "FAILED: ").append(check.description());
                if (!check.passed()) {
                    text.append(" (found ").append(check.actual() == null ? "nothing" : check.actual()).append(')');
                }
            }
        }
        return text.toString();
    }

    // --- HTML

    private static String html(RunResponse run) {
        List<Iteration> iterations = iterations(run);
        StringBuilder page = new StringBuilder("""
                <!DOCTYPE html>
                <html lang="en"><head><meta charset="utf-8">
                <meta name="viewport" content="width=device-width, initial-scale=1">
                <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
                <title>""").append(html(run.workflowName())).append(" run</title>\n<style>").append(STYLE)
                .append("</style></head><body>\n");
        page.append("<h1>").append(html(run.workflowName())).append(" <span class=\"status ")
                .append(run.status().name().toLowerCase(Locale.ROOT)).append("\">").append(word(run.status()))
                .append("</span></h1>\n<p class=\"meta\">Started ")
                .append(html(DateTimeFormatter.ofPattern("yyyy-MM-dd HH:mm:ss 'UTC'").withZone(ZoneOffset.UTC)
                        .format(run.startedAt())))
                .append(" · ").append(seconds(duration(run))).append(" s");
        if (run.message() != null) {
            page.append("<br>").append(html(run.message()));
        }
        page.append("</p>\n");
        if (iterations.size() > 1) {
            long failed = iterations.stream().filter(i -> i.status() == RunStatus.FAILED).count();
            page.append("<p>").append(iterations.size()).append(" iterations, ").append(failed).append(" failed.</p>\n");
        }
        for (Iteration iteration : iterations) {
            if (iterations.size() > 1) {
                page.append("<h2>#").append(iteration.number()).append(html(data(iteration))).append(" <span class=\"status ")
                        .append(iteration.status().name().toLowerCase(Locale.ROOT)).append("\">")
                        .append(word(iteration.status())).append("</span></h2>\n");
            }
            page.append("<table><thead><tr><th>Step</th><th>Result</th><th>Details</th><th>Time</th></tr></thead><tbody>\n");
            for (StepResult step : iteration.steps()) {
                page.append("<tr class=\"").append(step.status().name().toLowerCase(Locale.ROOT)).append("\"><td>")
                        .append(html(label(step))).append("</td><td>").append(word(step.status())).append("</td><td>")
                        .append(html(text(step.message())));
                if (step.request() != null) {
                    page.append("<br><code>").append(html(step.request().method() + " " + step.request().url()))
                            .append("</code>");
                }
                if (step.checks() != null && !step.checks().isEmpty()) {
                    page.append("<ul>");
                    for (CheckResult check : step.checks()) {
                        page.append("<li class=\"").append(check.passed() ? "ok" : "bad").append("\">")
                                .append(check.passed() ? "✓ " : "✗ ").append(html(check.description()));
                        if (!check.passed()) {
                            page.append(" <span class=\"meta\">found ")
                                    .append(html(check.actual() == null ? "nothing" : check.actual())).append("</span>");
                        }
                        page.append("</li>");
                    }
                    page.append("</ul>");
                }
                page.append("</td><td>").append(step.durationMs() == null ? "" : step.durationMs() + " ms")
                        .append("</td></tr>\n");
            }
            page.append("</tbody></table>\n");
        }
        return page.append("<p class=\"meta\">Made by Reqo.</p>\n</body></html>\n").toString();
    }

    private static final String STYLE = """
            body{font:14px/1.45 system-ui,sans-serif;margin:2rem auto;max-width:960px;padding:0 1rem;color:#1f2328}
            h1{font-size:1.4rem}h2{font-size:1.05rem;margin-top:1.6rem}
            .meta{color:#59636e}.status{font-size:.8rem;padding:.1rem .45rem;border-radius:.4rem;vertical-align:middle}
            .passed{background:#dafbe1}.failed{background:#ffebe9}.cancelled,.skipped,.running{background:#eff2f5}
            table{border-collapse:collapse;width:100%}th,td{border-bottom:1px solid #d1d9e0;padding:.4rem;text-align:left;
            vertical-align:top}tr.passed,tr.failed,tr.skipped{background:none}tr.failed td:nth-child(2){color:#cf222e}
            tr.passed td:nth-child(2){color:#1a7f37}tr.skipped{color:#59636e}code{font-size:.85em;word-break:break-all}
            ul{margin:.3rem 0;padding-left:1.1rem}li.bad{color:#cf222e}
            """;

    // --- shared

    /** A plain run is reported as one iteration. */
    private static List<Iteration> iterations(RunResponse run) {
        return run.iterations().isEmpty()
                ? List.of(new Iteration(1, run.status(), run.message(), java.util.Map.of(), run.steps(), run.variables()))
                : run.iterations();
    }

    private static String data(Iteration iteration) {
        if (iteration.data().isEmpty()) {
            return "";
        }
        StringBuilder text = new StringBuilder(" (");
        iteration.data().forEach((name, value) -> text.append(text.length() > 2 ? ", " : "").append(name).append('=')
                .append(value.length() > 40 ? value.substring(0, 40) + "…" : value));
        return text.append(')').toString();
    }

    private static String label(StepResult step) {
        return step.name() == null || step.name().isBlank() ? step.type() : step.name();
    }

    private static String word(Enum<?> status) {
        String name = status.name().toLowerCase(Locale.ROOT);
        return Character.toUpperCase(name.charAt(0)) + name.substring(1);
    }

    private static long duration(RunResponse run) {
        Instant end = run.finishedAt() == null ? run.startedAt() : run.finishedAt();
        return end.toEpochMilli() - run.startedAt().toEpochMilli();
    }

    private static String seconds(long millis) {
        return String.format(Locale.ROOT, "%.3f", millis / 1000.0);
    }

    private static int count(List<StepResult> steps, StepResult.Status status) {
        return (int) steps.stream().filter(step -> step.status() == status).count();
    }

    private static String text(String value) {
        return value == null ? "" : value;
    }

    private static String fileName(String name) {
        String safe = name.replaceAll("[^A-Za-z0-9._-]+", "-").replaceAll("^-+|-+$", "");
        return safe.isEmpty() ? "run" : safe.substring(0, Math.min(safe.length(), 60));
    }

    /** XML 1.0 allows no control characters but tab and line breaks, so those are dropped. */
    private static String xml(String text) {
        StringBuilder out = new StringBuilder(text.length());
        text.codePoints().forEach(c -> {
            switch (c) {
                case '<' -> out.append("&lt;");
                case '>' -> out.append("&gt;");
                case '&' -> out.append("&amp;");
                case '"' -> out.append("&quot;");
                case '\'' -> out.append("&apos;");
                default -> {
                    if (c >= 0x20 && c != 0xFFFE && c != 0xFFFF || c == '\t' || c == '\n' || c == '\r') {
                        out.appendCodePoint(c);
                    }
                }
            }
        });
        return out.toString();
    }

    private static String html(String text) {
        return text.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;").replace("\"", "&quot;")
                .replace("'", "&#39;");
    }
}
