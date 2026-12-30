/*
 * Copyright 2026 Gerd Wuetherich
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */
package io.hierograph.graphstore.jvm.store.model

/** Facts about Java type names that the read side needs to interpret dependency targets. */
object JavaTypeNames {

    /** The Java primitive type names, `void` included: dependency targets that are never a type node. */
    @JvmField
    val PRIMITIVES: Set<String> = setOf(
        "void", "boolean", "byte", "char", "short", "int", "long", "float", "double"
    )
}
