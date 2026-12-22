import { GRADLE_VERSIONS_REPORT_DIRECTORY_ENV } from './GradleReadVersionsInitScript';

export const GradleSetAppModuleBuildNumberInitScriptTemplate = `def appModuleDirectory = new String('<%- APP_MODULE_DIRECTORY_BASE64 %>'.decodeBase64(), 'UTF-8')
def versionCode = <%- BUILD_NUMBER %>
def readsVersionsOfProject = System.getenv('${GRADLE_VERSIONS_REPORT_DIRECTORY_ENV}') != null
gradle.afterProject { p ->
    def isAppModule = p.projectDir.canonicalPath == appModuleDirectory &&
        p.pluginManager.hasPlugin('com.android.application')
    if (!isAppModule || readsVersionsOfProject) {
        return
    }
    def android = p.extensions.getByName('android')
    // The Gradle scripts of Sentry and PostHog read the version code before the variants are complete.
    android.defaultConfig.versionCode = versionCode
    def hasLegacyVariantApi = android.hasProperty('applicationVariants') &&
        !'false'.equalsIgnoreCase(p.findProperty('android.enableLegacyVariantApi') as String)
    if (hasLegacyVariantApi) {
        android.applicationVariants.all { v ->
            v.outputs.each { it.versionCodeOverride = versionCode }
        }
    } else {
        def ac = p.extensions.getByName('androidComponents')
        ac.onVariants(ac.selector().all(), { v ->
            v.outputs.each { it.versionCode.set(versionCode) }
        } as org.gradle.api.Action)
    }
}
`;
