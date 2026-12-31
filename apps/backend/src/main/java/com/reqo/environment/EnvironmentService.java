package com.reqo.environment;

import com.reqo.common.error.NotFoundException;
import com.reqo.common.security.SecretCipher;
import com.reqo.project.ProjectService;
import java.time.Clock;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.function.Function;
import java.util.stream.Collectors;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
@Transactional
public class EnvironmentService {

    private final EnvironmentRepository environments;
    private final ProjectService projects;
    private final SecretCipher cipher;
    private final Clock clock;

    EnvironmentService(
            EnvironmentRepository environments, ProjectService projects, SecretCipher cipher, Clock clock) {
        this.environments = environments;
        this.projects = projects;
        this.cipher = cipher;
        this.clock = clock;
    }

    public List<EnvironmentResponse> list(String projectId) {
        projects.get(projectId);
        return environments.findByProjectIdOrderByCreatedAtAscIdAsc(projectId).stream()
                .map(this::toResponse).toList();
    }

    public EnvironmentResponse create(String projectId, EnvironmentInput input) {
        projects.get(projectId);
        return toResponse(environments.save(
                new Environment(projectId, input.name(), toStored(input.variables()), clock.instant())));
    }

    public EnvironmentResponse update(String id, EnvironmentInput input) {
        Environment environment = find(id);
        environment.update(input.name(), toStored(input.variables()), clock.instant());
        return toResponse(environment);
    }

    public void delete(String id) {
        environments.delete(find(id));
    }

    /**
     * Gives a lookup from variable name to value, or null for an unknown name. It works after the transaction
     * ends, and decrypts a secret only when asked for it, so one unreadable secret does not affect the rest.
     */
    public Function<String, String> variableLookup(String id) {
        Map<String, EnvironmentVariable> byName = find(id).getVariables().stream()
                .collect(Collectors.toMap(EnvironmentVariable::name, Function.identity()));
        return name -> {
            EnvironmentVariable variable = byName.get(name);
            if (variable == null) {
                return null;
            }
            return variable.secret() ? cipher.decrypt(variable.value()) : variable.value();
        };
    }

    /** The names of the secret variables. */
    public Set<String> secretNames(String id) {
        return find(id).getVariables().stream().filter(EnvironmentVariable::secret).map(EnvironmentVariable::name)
                .collect(Collectors.toUnmodifiableSet());
    }

    private Environment find(String id) {
        return environments.findById(id).orElseThrow(() -> new NotFoundException("Environment", id));
    }

    private List<EnvironmentVariable> toStored(List<VariableDto> variables) {
        return variables.stream().map(variable -> {
            String value = variable.value() == null ? "" : variable.value();
            return new EnvironmentVariable(
                    variable.name(), variable.secret() ? cipher.encrypt(value) : value, variable.secret());
        }).toList();
    }

    private EnvironmentResponse toResponse(Environment environment) {
        List<VariableDto> variables = environment.getVariables().stream()
                .map(stored -> new VariableDto(
                        stored.name(),
                        stored.secret() ? cipher.decryptOrNull(stored.value()) : stored.value(),
                        stored.secret()))
                .toList();
        return new EnvironmentResponse(
                environment.getId(), environment.getProjectId(), environment.getName(), variables);
    }
}
