package com.dcai.semanticservice.graph

import java.util.Base64

class FusekiCredentials(user: String, password: String) {
    internal val authorization = "Basic " + Base64.getEncoder().encodeToString("$user:$password".toByteArray())

    init {
        require(user.isNotBlank() && ':' !in user && password.isNotBlank()) { "Invalid Fuseki credentials" }
    }
}
