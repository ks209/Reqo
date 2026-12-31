package com.reqo.execution;

import com.reqo.ReqoApplication;
import com.reqo.environment.EnvironmentInput;
import com.reqo.environment.EnvironmentResponse;
import com.reqo.environment.EnvironmentService;
import com.reqo.environment.VariableDto;
import com.reqo.project.ProjectResponse;
import com.reqo.transfer.ProjectFiles;
import com.reqo.transfer.ProjectTransfer;
import com.reqo.workflow.WorkflowService;
import com.reqo.workflow.WorkflowSummary;
import java.io.IOException;
import java.io.PrintStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.LinkOption;
import java.nio.file.Path;
import java.security.SecureRandom;
import java.util.ArrayList;
import java.util.Base64;
import java.util.Comparator;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.stream.Stream;
import org.springframework.boot.SpringApplication;
import org.springframework.boot.WebApplicationType;
import org.springframework.context.ConfigurableApplicationContext;

/**
 * Runs the workflows of a project folder without the app, for CI: {@code java -jar reqo-backend.jar run <folder>}.
 * It uses a data folder of its own that it deletes afterwards, and opens no port. Exits with 0 when every run passed,
 * 1 when one did not, and 2 when it could not start.
 */
public final class HeadlessRun {

    static final String USAGE = """
            Runs the workflows of a project folder exported from Reqo, and exits with 1 if one fails.

            Usage: java -jar reqo-backend.jar run <folder> [options]

              --env NAME          the environment to use
              --workflow NAME     run only this workflow; give it more than once for several
              --var NAME=VALUE    set a variable of the environment, such as a secret, which folders leave empty
              --data FILE         a CSV or JSON file: each workflow runs once for each row
              --iterations N      run each workflow N times
              --seed N            make {{$random...}} values the same in every run
              --keep-going        go on with the steps that do not depend on a failed one
              --junit FILE        write a JUnit report, for CI test results
              --html FILE         write a report to open in a browser

            Variables also come from the environment as REQO_VAR_<NAME>, such as REQO_VAR_token.
            """;

    private static final int MAX_WAIT_MINUTES = 60;

    /** What the command line asked for. */
    record Options(Path folder, String environment, List<String> workflows, Map<String, String> variables, Path data,
            Integer iterations, Long seed, boolean keepGoing, Path junit, Path html) {}

    static final class UsageException extends Exception {
        UsageException(String message) {
            super(message);
        }
    }

    private HeadlessRun() {}

    public static void main(String[] args) {
        System.exit(run(args, System.getenv(), System.out, System.err));
    }

    static int run(String[] args, Map<String, String> env, PrintStream out, PrintStream err) {
        Options options;
        ProjectFiles files;
        String data;
        try {
            options = parse(args, env);
            files = readFolder(options.folder());
            data = options.data() == null ? "" : Files.readString(options.data(), StandardCharsets.UTF_8);
        } catch (UsageException e) {
            err.println(e.getMessage());
            err.println();
            err.print(USAGE);
            return 2;
        } catch (IOException e) {
            err.println("Could not read " + e.getMessage());
            return 2;
        }
        Path dataDir;
        try {
            dataDir = Files.createTempDirectory("reqo-run-");
        } catch (IOException e) {
            err.println("Could not make a data folder: " + e.getMessage());
            return 2;
        }
        try (ConfigurableApplicationContext context = start(dataDir)) {
            return execute(context, options, files, data, out, err);
        } catch (UsageException e) {
            err.println(e.getMessage());
            return 2;
        } catch (RuntimeException e) {
            err.println("Could not run the workflows: " + e.getMessage());
            return 2;
        } finally {
            deleteQuietly(dataDir);
        }
    }

    static Options parse(String[] args, Map<String, String> env) throws UsageException {
        Path folder = null;
        String environment = null;
        List<String> workflows = new ArrayList<>();
        Map<String, String> variables = new LinkedHashMap<>();
        env.forEach((name, value) -> {
            if (name.startsWith("REQO_VAR_") && name.length() > "REQO_VAR_".length()) {
                variables.put(name.substring("REQO_VAR_".length()), value);
            }
        });
        Path data = null;
        Integer iterations = null;
        Long seed = null;
        boolean keepGoing = false;
        Path junit = null;
        Path html = null;
        for (int i = 0; i < args.length; i++) {
            String arg = args[i];
            switch (arg) {
                case "--env" -> environment = value(args, ++i, arg);
                case "--workflow" -> workflows.add(value(args, ++i, arg));
                case "--var" -> {
                    String pair = value(args, ++i, arg);
                    int equals = pair.indexOf('=');
                    if (equals <= 0) {
                        throw new UsageException("Give --var as NAME=VALUE, not " + pair + ".");
                    }
                    variables.put(pair.substring(0, equals), pair.substring(equals + 1));
                }
                case "--data" -> data = Path.of(value(args, ++i, arg));
                case "--iterations" -> iterations = number(value(args, ++i, arg), arg).intValue();
                case "--seed" -> seed = number(value(args, ++i, arg), arg);
                case "--keep-going" -> keepGoing = true;
                case "--junit" -> junit = Path.of(value(args, ++i, arg));
                case "--html" -> html = Path.of(value(args, ++i, arg));
                case "--help", "-h" -> throw new UsageException("");
                default -> {
                    if (arg.startsWith("-") || folder != null) {
                        throw new UsageException("Unknown option: " + arg);
                    }
                    folder = Path.of(arg);
                }
            }
        }
        if (folder == null) {
            throw new UsageException("Name the project folder to run.");
        }
        if (data != null && iterations != null) {
            throw new UsageException("Give either --data or --iterations, not both.");
        }
        return new Options(folder, environment, List.copyOf(workflows), variables, data, iterations, seed, keepGoing,
                junit, html);
    }

    private static String value(String[] args, int index, String option) throws UsageException {
        if (index >= args.length) {
            throw new UsageException(option + " needs a value.");
        }
        return args[index];
    }

    private static Long number(String text, String option) throws UsageException {
        try {
            return Long.parseLong(text);
        } catch (NumberFormatException e) {
            throw new UsageException(option + " needs a whole number, not " + text + ".");
        }
    }

    /** Reads reqo.json and the .json files of its folders, as the app does. Links are not followed. */
    static ProjectFiles readFolder(Path folder) throws IOException, UsageException {
        Path about = folder.resolve("reqo.json");
        if (!Files.isRegularFile(about, LinkOption.NOFOLLOW_LINKS)) {
            throw new UsageException(folder + " is not a project folder exported from Reqo. It has no reqo.json file.");
        }
        List<ProjectFiles.File> files = new ArrayList<>();
        files.add(new ProjectFiles.File("reqo.json", Files.readString(about, StandardCharsets.UTF_8)));
        for (String managed : List.of("collections", "environments", "workflows", "mocks")) {
            Path dir = folder.resolve(managed);
            for (Path entry : list(dir)) {
                String name = entry.getFileName().toString();
                if (Files.isRegularFile(entry, LinkOption.NOFOLLOW_LINKS) && name.endsWith(".json")) {
                    files.add(new ProjectFiles.File(managed + "/" + name, Files.readString(entry, StandardCharsets.UTF_8)));
                } else if (managed.equals("collections") && Files.isDirectory(entry, LinkOption.NOFOLLOW_LINKS)) {
                    for (Path inner : list(entry)) {
                        String innerName = inner.getFileName().toString();
                        if (Files.isRegularFile(inner, LinkOption.NOFOLLOW_LINKS) && innerName.endsWith(".json")) {
                            files.add(new ProjectFiles.File(managed + "/" + name + "/" + innerName,
                                    Files.readString(inner, StandardCharsets.UTF_8)));
                        }
                    }
                }
            }
        }
        return new ProjectFiles(files);
    }

    private static List<Path> list(Path dir) throws IOException {
        if (!Files.isDirectory(dir, LinkOption.NOFOLLOW_LINKS)) {
            return List.of();
        }
        try (Stream<Path> entries = Files.list(dir)) {
            return entries.sorted().toList();
        }
    }

    private static ConfigurableApplicationContext start(Path dataDir) {
        SecureRandom random = new SecureRandom();
        byte[] token = new byte[32];
        byte[] key = new byte[32];
        random.nextBytes(token);
        random.nextBytes(key);
        SpringApplication application = new SpringApplication(ReqoApplication.class);
        application.setWebApplicationType(WebApplicationType.NONE);
        application.setLogStartupInfo(false);
        // Given as arguments, so an application.properties in the folder it runs from cannot change them.
        return application.run(
                "--reqo.data-dir=" + dataDir,
                "--reqo.auth-token=" + HexFormat.of().formatHex(token),
                "--reqo.encryption-key=" + Base64.getEncoder().encodeToString(key),
                "--reqo.desktop-managed=false",
                // The log goes to the data folder only, so the output shows the results alone.
                "--logging.level.root=WARN",
                "--logging.threshold.console=OFF");
    }

    private static int execute(ConfigurableApplicationContext context, Options options, ProjectFiles files, String data,
            PrintStream out, PrintStream err) throws UsageException {
        ProjectResponse project = context.getBean(ProjectTransfer.class).importFiles(files);
        EnvironmentService environments = context.getBean(EnvironmentService.class);
        String environmentId = chooseEnvironment(environments, project.id(), options);
        List<WorkflowSummary> chosen = chooseWorkflows(context.getBean(WorkflowService.class).list(project.id()),
                options.workflows());
        RunService runs = context.getBean(RunService.class);
        out.println("Project " + project.name() + (options.environment() == null ? ""
                : ", environment " + options.environment()));
        List<RunResponse> finished = new ArrayList<>();
        for (WorkflowSummary workflow : chosen) {
            RunResponse run = runs.start(workflow.id(), new RunInput(environmentId, options.keepGoing(), false,
                    options.seed(), options.iterations(), data));
            run = waitFor(runs, run.id());
            finished.add(run);
            print(run, out);
        }
        long failed = finished.stream().filter(run -> run.status() != RunStatus.PASSED).count();
        out.println();
        out.println(failed == 0 ? "All " + finished.size() + " passed."
                : failed + " of " + finished.size() + " did not pass.");
        try {
            if (options.junit() != null) {
                write(options.junit(), RunReports.junitOf(finished));
            }
            if (options.html() != null) {
                write(options.html(), RunReports.htmlOf(finished));
            }
        } catch (IOException e) {
            err.println("Could not write the report: " + e.getMessage());
            return 2;
        }
        return failed == 0 ? 0 : 1;
    }

    private static String chooseEnvironment(EnvironmentService environments, String projectId, Options options)
            throws UsageException {
        List<EnvironmentResponse> all = environments.list(projectId);
        if (options.environment() == null) {
            if (!options.variables().isEmpty() && all.size() == 1) {
                return withVariables(environments, all.getFirst(), options.variables());
            }
            if (!options.variables().isEmpty()) {
                throw new UsageException("Choose the environment for the variables with --env.");
            }
            return null;
        }
        EnvironmentResponse environment = all.stream()
                .filter(candidate -> candidate.name().equalsIgnoreCase(options.environment())).findFirst()
                .orElseThrow(() -> new UsageException("The project has no environment named " + options.environment()
                        + ". It has: " + names(all.stream().map(EnvironmentResponse::name).toList()) + "."));
        return withVariables(environments, environment, options.variables());
    }

    /** Sets the given variables, keeping whether each is secret, and adds the others as secret ones. */
    private static String withVariables(EnvironmentService environments, EnvironmentResponse environment,
            Map<String, String> variables) {
        if (variables.isEmpty()) {
            return environment.id();
        }
        Map<String, VariableDto> merged = new LinkedHashMap<>();
        environment.variables().forEach(variable -> merged.put(variable.name(), variable));
        variables.forEach((name, value) -> {
            VariableDto existing = merged.get(name);
            merged.put(name, new VariableDto(name, value, existing == null || existing.secret()));
        });
        environments.update(environment.id(), new EnvironmentInput(environment.name(), List.copyOf(merged.values())));
        return environment.id();
    }

    private static List<WorkflowSummary> chooseWorkflows(List<WorkflowSummary> all, List<String> names)
            throws UsageException {
        if (all.isEmpty()) {
            throw new UsageException("The project has no workflows.");
        }
        if (names.isEmpty()) {
            return all.stream().sorted(Comparator.comparing(w -> w.name().toLowerCase(Locale.ROOT))).toList();
        }
        List<WorkflowSummary> chosen = new ArrayList<>();
        for (String name : names) {
            chosen.add(all.stream().filter(workflow -> workflow.name().equalsIgnoreCase(name)).findFirst()
                    .orElseThrow(() -> new UsageException("The project has no workflow named " + name + ". It has: "
                            + names(all.stream().map(WorkflowSummary::name).toList()) + ".")));
        }
        return chosen;
    }

    private static String names(List<String> names) {
        return names.isEmpty() ? "none" : String.join(", ", names);
    }

    private static RunResponse waitFor(RunService runs, String id) {
        long deadline = System.nanoTime() + MAX_WAIT_MINUTES * 60_000_000_000L;
        while (true) {
            RunResponse run = runs.get(id);
            if (run.status() != RunStatus.RUNNING) {
                return run;
            }
            if (System.nanoTime() > deadline) {
                runs.cancel(id);
            }
            try {
                Thread.sleep(200);
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
                runs.cancel(id);
                return runs.get(id);
            }
        }
    }

    private static void print(RunResponse run, PrintStream out) {
        out.println();
        out.println(mark(run.status()) + " " + run.workflowName() + ": " + run.status().name().toLowerCase(Locale.ROOT)
                + (run.message() == null ? "" : ". " + run.message()));
        for (StepResult step : run.steps()) {
            if (step.status() == StepResult.Status.SKIPPED) {
                continue;
            }
            out.println("    " + (step.status() == StepResult.Status.PASSED ? "ok  " : "FAIL") + " " + step.name()
                    + (step.durationMs() == null ? "" : " (" + step.durationMs() + " ms)")
                    + (step.status() == StepResult.Status.FAILED && step.message() != null ? ": " + step.message() : ""));
        }
    }

    private static String mark(RunStatus status) {
        return status == RunStatus.PASSED ? "PASS" : "FAIL";
    }

    private static void write(Path file, String content) throws IOException {
        Path parent = file.toAbsolutePath().getParent();
        if (parent != null) {
            Files.createDirectories(parent);
        }
        Files.writeString(file, content, StandardCharsets.UTF_8);
    }

    private static void deleteQuietly(Path dir) {
        try (Stream<Path> paths = Files.walk(dir)) {
            paths.sorted(Comparator.reverseOrder()).forEach(path -> path.toFile().delete());
        } catch (IOException e) {
            // A temporary folder; the system clears it eventually.
        }
    }
}
