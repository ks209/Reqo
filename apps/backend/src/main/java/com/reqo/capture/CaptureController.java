package com.reqo.capture;

import jakarta.validation.Valid;
import java.util.List;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/capture")
class CaptureController {

    record Switch(boolean running, boolean wifi) {}

    record Code(@NotNull @Size(max = 1000) String code) {}

    record Address(@NotNull @Size(max = 100) String address) {}

    record Rules(@NotNull @Size(max = 50) List<@Valid @NotNull CaptureRule> rules) {}

    private final CaptureService service;

    CaptureController(CaptureService service) {
        this.service = service;
    }

    /** The state, and the calls after the given one. The app asks this repeatedly to follow along. */
    @GetMapping
    CaptureState state(@RequestParam(defaultValue = "0") long after) {
        return service.state(after);
    }

    @PutMapping
    @ResponseStatus(HttpStatus.NO_CONTENT)
    void change(@RequestBody Switch wanted) {
        if (wanted.running()) {
            service.start(wanted.wifi());
        } else {
            service.stop();
        }
    }

    @PostMapping("/pairing")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    void resetPairing() {
        service.resetPairing();
    }

    @PutMapping("/pairing")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    void useCode(@Valid @RequestBody Code code) {
        service.useCode(code.code());
    }

    /** Asks the app at an address to connect. It shows up in the state once it has. */
    @PostMapping("/phones")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    void connect(@Valid @RequestBody Address address) {
        service.connectAddress(address.address());
    }

    @PutMapping("/phones/{id}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    void connectPhone(@PathVariable String id) {
        service.connectPhone(id);
    }

    @DeleteMapping("/phones/{id}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    void disconnectPhone(@PathVariable String id) {
        service.disconnectPhone(id);
    }

    /** The calls with these ids that are still kept, in full, oldest first. For exporting them. */
    @GetMapping("/calls")
    List<CapturedCall> calls(@RequestParam @Size(max = CaptureStore.MAX_CALLS) List<Long> ids) {
        return service.calls(ids);
    }

    @PostMapping("/calls/{id}/replay")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    void replay(@PathVariable long id) {
        service.replay(id);
    }

    /** The messages of the WebSocket that a call opened. */
    @GetMapping("/calls/{id}/frames")
    List<Frame> frames(@PathVariable long id) {
        return service.frames(id);
    }

    @GetMapping("/rules")
    Rules rules() {
        return new Rules(service.rules());
    }

    @PutMapping("/rules")
    Rules setRules(@Valid @RequestBody Rules rules) {
        return new Rules(service.setRules(rules.rules()));
    }

    @GetMapping("/calls/{id}")
    CapturedCall call(@PathVariable long id) {
        return service.call(id);
    }

    @DeleteMapping("/calls")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    void clear() {
        service.clear();
    }
}
