import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const REQUIRED = '21';
const javac = process.platform === 'win32' ? 'javac.exe' : 'javac';

function isRequiredJdk(home) {
  if (!home || !existsSync(join(home, 'bin', javac))) return false;
  try {
    const release = readFileSync(join(home, 'release'), 'utf8');
    return new RegExp(`^JAVA_VERSION="${REQUIRED}[."]`, 'm').test(release);
  } catch {
    return false;
  }
}

function children(directory, suffix = '') {
  try {
    return readdirSync(directory).map((name) => join(directory, name, suffix));
  } catch {
    return [];
  }
}

function candidates() {
  const programFiles = process.env.ProgramFiles ?? 'C:\\Program Files';
  return [
    process.env.REQO_JAVA_HOME,
    process.env.JAVA_HOME,
    ...children(join(programFiles, 'Eclipse Adoptium')),
    ...children(join(programFiles, 'Java')),
    ...children(join(programFiles, 'Microsoft')),
    ...children(join(programFiles, 'Amazon Corretto')),
    ...children(join(homedir(), '.jdks')),
    ...children('/usr/lib/jvm'),
    ...children('/Library/Java/JavaVirtualMachines', join('Contents', 'Home')),
    // IntelliJ's bundled runtime is a full Java 21 JDK, so it works when no other is installed.
    ...children(join(programFiles, 'JetBrains'), 'jbr'),
  ];
}

/** The home of a Java 21 JDK, or undefined. */
export function findJavaHome() {
  return candidates().find(isRequiredJdk);
}

/** Returns the home of a Java 21 JDK, or exits with instructions. */
export function requireJavaHome() {
  const home = findJavaHome();
  if (!home) {
    console.error(
      `Reqo needs a Java ${REQUIRED} JDK and none was found.\n` +
        'Install one, such as Eclipse Temurin 21, or set REQO_JAVA_HOME to its folder.',
    );
    process.exit(1);
  }
  return home;
}
