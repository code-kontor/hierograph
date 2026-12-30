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
package io.hierograph.server.mapping

import io.hierograph.graphstore.jvm.facts.DependencyKind
import io.hierograph.hierarchicalgraph.model.api.ICoreDependency
import io.hierograph.hierarchicalgraph.model.api.IDependencySource

/**
 * The dependency source for a GraphStore-backed [io.hierograph.hierarchicalgraph.model.api.HierarchicalGraphModel]: the
 * type-level dependency's [kinds], the count of detail facts per [DependencyKind] behind it (see
 * [io.hierograph.graphstore.jvm.store.TypeDependency]). The core dependency's weight is their sum; its
 * attribute bitmap is the flag view of them.
 *
 * A large model has hundreds of thousands of these, so the source stores nothing but [kinds] — which
 * [GraphStoreToHierarchicalGraphModel] shares between all dependencies with the same counts — and the back reference.
 */
class GraphStoreDependencySource(
    val kinds: Map<DependencyKind, Int>,
) : IDependencySource {
    override var dependency: ICoreDependency? = null

    /**
     * The pair of the endpoints' node identifiers (their content-addressed handles), derived on access from
     * the bound [dependency]: the model has one core dependency per type pair, so the pair identifies it. Not
     * stored — a string of both endpoint keys took about 280 bytes per dependency.
     */
    override val identifier: Any
        get() {
            val dep = checkNotNull(dependency) { "The dependency source is not bound to a dependency yet" }
            return dep.from.identifier to dep.to.identifier
        }

    companion object {
        /** The [kinds] of [dependency], or none when it was not mapped from a GraphStore. */
        fun kindsOf(dependency: ICoreDependency): Map<DependencyKind, Int> =
            (dependency.dependencySource as? GraphStoreDependencySource)?.kinds.orEmpty()

        /** The summed [kinds] of [dependencies], as one map. */
        fun kindsOf(dependencies: Iterable<ICoreDependency>): Map<DependencyKind, Int> {
            val sum = java.util.EnumMap<DependencyKind, Int>(DependencyKind::class.java)
            for (dep in dependencies) for ((kind, count) in kindsOf(dep)) sum.merge(kind, count, Int::plus)
            return sum
        }
    }
}
