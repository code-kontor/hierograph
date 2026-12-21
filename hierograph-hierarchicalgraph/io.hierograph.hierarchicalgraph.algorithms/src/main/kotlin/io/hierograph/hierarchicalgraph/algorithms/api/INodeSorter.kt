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
package io.hierograph.hierarchicalgraph.algorithms.api

import io.hierograph.hierarchicalgraph.model.api.IAggregatedDependency
import io.hierograph.hierarchicalgraph.model.api.INode
import io.hierograph.hierarchicalgraph.model.api.IHierarchy

interface INodeSorter {
    fun sort(nodes: List<INode>, hierarchy: IHierarchy): SortResult
}

/**
 * The result of [INodeSorter.sort].
 *
 * @property orderedNodes a permutation of the sorted nodes.
 * @property upwardDependencies the dependencies that point back in [orderedNodes].
 * @property isExact whether [orderedNodes] is proven to put the least possible weight on [upwardDependencies].
 */
data class SortResult(
    val orderedNodes: List<INode>,
    val upwardDependencies: List<IAggregatedDependency>,
    val isExact: Boolean = false,
)
