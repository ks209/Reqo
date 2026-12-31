package com.reqo;

import com.reqo.execution.HeadlessRun;
import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;
import org.springframework.boot.context.properties.ConfigurationPropertiesScan;

@SpringBootApplication
@ConfigurationPropertiesScan
public class ReqoApplication {

    public static void main(String[] args) {
        if (args.length > 0 && args[0].equals("run")) {
            // Runs the workflows of a project folder and exits, for CI. See HeadlessRun.
            HeadlessRun.main(java.util.Arrays.copyOfRange(args, 1, args.length));
            return;
        }
        SpringApplication.run(ReqoApplication.class, args);
    }
}
