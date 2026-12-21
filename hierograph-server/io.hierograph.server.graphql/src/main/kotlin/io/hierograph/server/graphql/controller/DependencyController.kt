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
package io.hierograph.server.graphql.controller

import io.hierograph.hierarchicalgraph.model.api.ICoreDependency
import io.hierograph.hierarchicalgraph.model.api.INode
import io.hierograph.server.graphql.model.DependencyKindCount
import io.hierograph.server.mapping.GraphStoreDependencySource
import org.springframework.graphql.data.method.annotation.SchemaMapping
import org.springframework.stereotype.Controller

@Controller
class DependencyController {

    @SchemaMapping(typeName = "Dependency")
    fun id(dependency: ICoreDependency): String =
        HierarchicalGraphController.coreDependencyId(dependency)

    @SchemaMapping(typeName = "Dependency")
    fun sourceNode(dependency: ICoreDependency): INode = dependency.from

    @SchemaMapping(typeName = "Dependency")
    fun targetNode(dependency: ICoreDependency): INode = dependency.to

    @SchemaMapping(typeName = "Dependency")
    fun type(dependency: ICoreDependency): String = dependency.type

    @SchemaMapping(typeName = "Dependency")
    fun weight(dependency: ICoreDependency): Int = dependency.weight

    @SchemaMapping(typeName = "Dependency")
    fun kinds(dependency: ICoreDependency): List<DependencyKindCount> = kindsOf(dependency)

    companion object {
        /** What the references of [dependency] are, by kind, the most frequent first (ties by name). */
        fun kindsOf(dependency: ICoreDependency): List<DependencyKindCount> =
            GraphStoreDependencySource.kindsOf(dependency).entries
                .map { (kind, count) -> DependencyKindCount(kind.value, count) }
                .sortedWith(compareByDescending<DependencyKindCount> { it.count }.thenBy { it.kind })
    }
}
