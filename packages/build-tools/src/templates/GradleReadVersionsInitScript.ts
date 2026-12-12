export const GRADLE_VERSIONS_REPORT_DIRECTORY_ENV = 'EAS_GRADLE_VERSIONS_REPORT_DIR';

export const GradleReadVersionsInitScript = `import groovy.json.JsonOutput
import java.nio.charset.StandardCharsets
import java.nio.file.Files
import java.nio.file.Paths

def reportDir = Paths.get(System.getenv('${GRADLE_VERSIONS_REPORT_DIRECTORY_ENV}'))
gradle.afterProject { p ->
    if (!p.pluginManager.hasPlugin('com.android.application')) {
        return
    }
    // The classes of the Android Gradle plugin are on the class path of the project, not of an init script.
    def loader = p.plugins.getPlugin('com.android.application').class.classLoader
    def packageTypes = ['APK', 'BUNDLE'].collect {
        loader.loadClass('com.android.build.api.artifact.SingleArtifact$' + it).getField('INSTANCE').get(null)
    }
    def ac = p.extensions.getByName('androidComponents')
    ac.onVariants(ac.selector().all(), { v ->
        def packages = packageTypes.collect { p.files(v.artifacts.get(it)) }
        gradle.taskGraph.whenReady { graph ->
            def isPackaged = packages.any { files ->
                def producers = files.buildDependencies.getDependencies(null)
                producers && producers.every { graph.hasTask(it) && it.enabled }
            }
            if (isPackaged) {
                def outputs = v.outputs.findAll { it.enabled.get() }
                def row = [
                    projectDir: p.projectDir.canonicalPath,
                    projectPath: p.path,
                    variant: v.name,
                    applicationId: v.applicationId.getOrNull(),
                    versionName: outputs.collect { it.versionName.getOrNull() }.find { it != null },
                    versionCodes: outputs.collect { it.versionCode.getOrNull() }
                ]
                def file = Files.createTempFile(reportDir, 'row-', '.json')
                Files.write(file, JsonOutput.toJson(row).getBytes(StandardCharsets.UTF_8))
            }
        }
    } as org.gradle.api.Action)
}
`;
