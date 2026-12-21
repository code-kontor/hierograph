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

import io.hierograph.hierarchicalgraph.model.api.AggregatedDependency
import io.hierograph.hierarchicalgraph.model.api.HGNode

interface IDependencyStructureMatrix {
    val orderedNodes: List<HGNode>
    val upwardDependencies: List<AggregatedDependency>
    /** The cycles: each lists its nodes in [orderedNodes] order, and the cycles are sorted by their first node. */
    val cycles: List<List<HGNode>>

    /** Whether every cycle got the exact order, the one with the least upward weight (an acyclic set always does). */
    val isOrderExact: Boolean

    fun isCellInCycle(i: Int, j: Int): Boolean
    fun isRowInCycle(i: Int): Boolean
    fun getWeight(i: Int, j: Int): Int
    fun getMatrix(): Array<IntArray>
}
