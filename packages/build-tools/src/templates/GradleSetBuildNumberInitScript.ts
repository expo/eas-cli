export const GradleSetBuildNumberInitScriptTemplate = `import groovy.json.JsonSlurper

def variants = new JsonSlurper().parseText(new String('<%- VARIANTS_JSON_BASE64 %>'.decodeBase64(), 'UTF-8'))
def versionCode = <%- BUILD_NUMBER %>
gradle.afterProject { p ->
    if (!p.pluginManager.hasPlugin('com.android.application')) {
        return
    }
    def variantNames = variants.findAll { it.projectDir == p.projectDir.canonicalPath }.collect { it.variant } as Set
    if (variantNames.isEmpty()) {
        return
    }
    // AGP lets a versionCodeOverride from applicationVariants replace a version code that onVariants set. AGP 9's
    // new DSL has no applicationVariants, and AGP 8.13 fails on it when android.enableLegacyVariantApi is false.
    def android = p.extensions.getByName('android')
    def hasLegacyVariantApi = android.hasProperty('applicationVariants') &&
        !'false'.equalsIgnoreCase(p.findProperty('android.enableLegacyVariantApi') as String)
    if (hasLegacyVariantApi) {
        android.applicationVariants.all { v ->
            if (variantNames.contains(v.name)) {
                v.outputs.each { it.versionCodeOverride = versionCode }
            }
        }
    } else {
        def ac = p.extensions.getByName('androidComponents')
        ac.onVariants(ac.selector().all(), { v ->
            if (variantNames.contains(v.name)) {
                v.outputs.each { it.versionCode.set(versionCode) }
            }
        } as org.gradle.api.Action)
    }
}
`;
