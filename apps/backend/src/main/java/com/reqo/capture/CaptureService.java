package com.reqo.capture;

import com.reqo.common.error.NotFoundException;
import jakarta.annotation.PreDestroy;
import java.net.BindException;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.NetworkInterface;
import java.net.SocketException;
import java.net.URLEncoder;
import java.net.UnknownHostException;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.util.Collection;
import java.util.Comparator;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.TimeoutException;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.springframework.http.HttpStatus;
import org.springframework.http.ProblemDetail;
import org.springframework.stereotype.Service;
import org.springframework.web.ErrorResponseException;
import tools.jackson.databind.json.JsonMapper;

/** Turns capture on and off. It is off whenever Reqo starts. */
@Service
class CaptureService {

    static final Pattern IP_ADDRESS = Pattern.compile("((25[0-5]|2[0-4]\\d|1?\\d?\\d)(\\.(?!$)|$)){4}");

    /** Found anywhere in the text, so that the whole line from an app's code can be pasted. */
    private static final Pattern CODE = Pattern.compile("reqo:1:(\\d{1,5}):([0-9a-f]{32})(?![0-9a-f])");

    /** Phones try each one in turn, so not too many. */
    private static final int MAX_ADDRESSES = 4;

    private final CaptureProperties properties;
    private final PairingService pairings;
    private final CaptureStore store;
    private final JsonMapper json;

    private CaptureListener listener;
    private PhoneFinder finder; // only with Wi-Fi
    private final Set<String> chosenPhones = ConcurrentHashMap.newKeySet();
    /** Apps that were disconnected, with their address. Kept while Reqo runs, until they are asked to connect. */
    private final Map<String, String> refusedPhones = new ConcurrentHashMap<>();
    private boolean wifi;
    private String pairingCode;
    private String pairingLink;
    /** Kept while Reqo runs, also while capture is off. */
    private volatile List<CaptureRule> rules = List.of();

    CaptureService(CaptureProperties properties, PairingService pairings, CaptureStore store, JsonMapper json) {
        this.properties = properties;
        this.pairings = pairings;
        this.store = store;
        this.json = json;
    }

    synchronized CaptureState state(long after) {
        CaptureStore.Page page = store.after(after);
        return new CaptureState(listener != null, wifi, properties.port(), pairingCode, pairingLink,
                phones(), page.first(), page.latest(), page.calls());
    }

    private List<Phone> phones() {
        if (listener == null) {
            return List.of();
        }
        Map<String, Phone> phones = new HashMap<>();
        if (finder != null) {
            finder.phones().forEach(phone -> phones.put(phone.id(), phone));
        }
        listener.phones().forEach(phone -> phones.put(phone.id(), phone));
        return phones.values().stream().sorted(Comparator.comparing(Phone::name).thenComparing(Phone::id)).toList();
    }

    /** Connects to a phone that was found. */
    synchronized void connectPhone(String id) {
        for (Phone phone : phones()) {
            if (phone.id().equals(id) && phone.address() != null) {
                allow(phone.address());
            }
        }
        refusedPhones.remove(id);
        if (!finder().connect(id)) {
            throw new NotFoundException("Phone", id);
        }
    }

    /** Lets the apps at an address connect again, after they were disconnected. */
    private void allow(String address) {
        refusedPhones.values().removeIf(address::equals);
    }

    synchronized void connectAddress(String address) {
        String text = address.trim();
        if (!IP_ADDRESS.matcher(text).matches()) {
            throw problem(HttpStatus.BAD_REQUEST, "INVALID_ADDRESS", "Enter an IP address, such as 192.168.1.20.", null);
        }
        try {
            PhoneFinder finder = finder();
            allow(text);
            finder.connect(InetAddress.getByName(text));
        } catch (UnknownHostException e) {
            throw new IllegalStateException(e); // Not for an IP address.
        }
    }

    synchronized void disconnectPhone(String id) {
        for (Phone phone : phones()) {
            if (phone.id().equals(id) && finder != null && phone.address() != null) {
                finder.forget(id, phone.address());
            }
        }
        if (listener != null) {
            listener.disconnect(id);
        }
    }

    private PhoneFinder finder() {
        if (finder == null) {
            throw problem(HttpStatus.CONFLICT, "WIFI_OFF", "Turn on Wi-Fi capture first.", null);
        }
        return finder;
    }

    synchronized void start(boolean overWifi) {
        if (listener != null && wifi == overWifi) {
            return;
        }
        stop();
        open(pairings.get(), overWifi);
    }

    @PreDestroy
    synchronized void stop() {
        if (listener != null) {
            listener.shutDown();
        }
        if (finder != null) {
            finder.close();
        }
        listener = null;
        finder = null;
        wifi = false;
        pairingCode = null;
        pairingLink = null;
    }

    /** Makes every earlier pairing code useless. */
    synchronized void resetPairing() {
        use(pairings.reset());
    }

    /** Takes over the code that an app was built with, so that this computer can see its calls too. */
    synchronized void useCode(String text) {
        Matcher matcher = CODE.matcher(text);
        if (!matcher.find()) {
            throw problem(HttpStatus.BAD_REQUEST, "INVALID_CODE", "This is not a pairing code. It starts with reqo:1:", null);
        }
        if (Integer.parseInt(matcher.group(1)) != properties.port()) {
            throw problem(HttpStatus.BAD_REQUEST, "INVALID_CODE", "The code is for port " + matcher.group(1)
                    + ", but this Reqo uses " + properties.port() + ". Set REQO_CAPTURE_PORT to change it.", null);
        }
        if (!matcher.group(2).equals(pairings.get().token())) {
            use(pairings.use(matcher.group(2)));
        }
    }

    private void use(Pairing pairing) {
        if (listener != null) {
            boolean overWifi = wifi;
            stop();
            open(pairing, overWifi);
        }
    }

    CapturedCall call(long id) {
        return store.get(id).orElseThrow(() -> new NotFoundException("Captured call", String.valueOf(id)));
    }

    List<CapturedCall> calls(Collection<Long> ids) {
        return store.all(ids);
    }

    void clear() {
        store.clear();
    }

    /** A message to the apps, with "type" first, as the phone library writes its own. */
    @com.fasterxml.jackson.annotation.JsonInclude(com.fasterxml.jackson.annotation.JsonInclude.Include.NON_NULL)
    private record ToApp(String type, List<Object> rules, String ref) {}

    List<CaptureRule> rules() {
        return rules;
    }

    /** Replaces the rules, and gives them to the connected apps at once. */
    synchronized List<CaptureRule> setRules(List<CaptureRule> wanted) {
        if (wanted.stream().map(CaptureRule::id).distinct().count() != wanted.size()) {
            throw problem(HttpStatus.BAD_REQUEST, "INVALID_RULES", "Each rule needs its own id.", null);
        }
        rules = List.copyOf(wanted);
        if (listener != null) {
            listener.sendToAll(rulesMessage());
        }
        return rules;
    }

    private String rulesMessage() {
        List<Object> enabled = rules.stream().filter(CaptureRule::enabled).<Object>map(CaptureRule::forApp).toList();
        return json.writeValueAsString(new ToApp("rules", enabled, null));
    }

    List<Frame> frames(long id) {
        return store.frames(id).orElseThrow(() -> new NotFoundException("Captured call", String.valueOf(id)));
    }

    /** Asks the app that made a call to make it again, the same way. It is captured as a new call. */
    synchronized void replay(long id) {
        CapturedCall call = call(id);
        if (call.ref() == null || call.phone() == null) {
            throw problem(HttpStatus.CONFLICT, "CANNOT_REPLAY",
                    "This call cannot be made again on the phone. It needs version 0.5.0 of the Reqo library, and OkHttp.",
                    null);
        }
        String message = json.writeValueAsString(new ToApp("replay", null, call.ref()));
        if (listener == null || !listener.sendTo(call.phone(), message)) {
            throw problem(HttpStatus.CONFLICT, "APP_GONE",
                    "The app that made this call is no longer connected, or has restarted since.", null);
        }
    }

    private void open(Pairing pairing, boolean overWifi) {
        InetSocketAddress address = overWifi
                ? new InetSocketAddress(properties.port())
                : new InetSocketAddress("127.0.0.1", properties.port());
        CaptureListener next = null;
        try {
            next = new CaptureListener(address, pairing, store, json, refusedPhones, this::rulesMessage);
            next.open();
            pairingCode = "reqo:1:" + properties.port() + ":" + pairing.token();
            pairingLink = link(pairingCode, overWifi ? addresses() : List.of());
            if (overWifi) {
                finder = new PhoneFinder(properties.port(), pairing.id(), chosenPhones);
            }
            listener = next;
            wifi = overWifi;
        } catch (ExecutionException | GeneralSecurityException | TimeoutException | SocketException e) {
            if (next != null) {
                next.shutDown();
            }
            pairingCode = null;
            pairingLink = null;
            if (e instanceof BindException || e.getCause() instanceof BindException) {
                throw portInUse(e);
            }
            throw new IllegalStateException("Capture could not start", e);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new IllegalStateException("Interrupted while starting capture", e);
        }
    }

    /**
     * What the QR code holds: the pairing code with the addresses where phones can reach this computer, and its name for
     * the phone to show. Over USB, phones reach it at 127.0.0.1, which every code has.
     */
    static String link(String code, List<String> addresses) {
        String withAddresses = addresses.isEmpty() ? code : code + ":" + String.join(",", addresses);
        return "reqo://pair?c=" + encode(withAddresses) + "&n=" + encode(computerName());
    }

    private static String encode(String text) {
        return URLEncoder.encode(text, StandardCharsets.UTF_8).replace("+", "%20");
    }

    private static String computerName() {
        String name = System.getenv("COMPUTERNAME");
        if (name == null || name.isBlank()) {
            name = System.getenv("HOSTNAME");
        }
        if (name == null || name.isBlank()) {
            try {
                name = InetAddress.getLocalHost().getHostName();
            } catch (UnknownHostException e) {
                name = "Reqo";
            }
        }
        return name.length() > 60 ? name.substring(0, 60) : name;
    }

    /** This computer's addresses in local networks, which phones in them can reach. */
    private static List<String> addresses() {
        try {
            return NetworkInterface.networkInterfaces()
                    .filter(network -> {
                        try {
                            return network.isUp() && !network.isLoopback() && !network.isVirtual();
                        } catch (SocketException e) {
                            return false;
                        }
                    })
                    .flatMap(NetworkInterface::inetAddresses)
                    .filter(address -> address instanceof Inet4Address && address.isSiteLocalAddress())
                    .map(InetAddress::getHostAddress)
                    .distinct()
                    .limit(MAX_ADDRESSES)
                    .toList();
        } catch (SocketException e) {
            return List.of();
        }
    }

    private ErrorResponseException portInUse(Exception cause) {
        return problem(HttpStatus.CONFLICT, "PORT_IN_USE",
                "Port " + properties.port() + " is used by another program. Close it, or a second Reqo, and try again.", cause);
    }

    private static ErrorResponseException problem(HttpStatus status, String code, String message, Exception cause) {
        ProblemDetail problem = ProblemDetail.forStatusAndDetail(status, message);
        problem.setProperty("code", code);
        return new ErrorResponseException(status, problem, cause);
    }
}
