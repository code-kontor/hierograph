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

/**
 * One aggregated DSM edge among a node set: `from`/`to` are indices into the node list passed to
 * [io.hierograph.hierarchicalgraph.algorithms.DependencyAggregation.computePairwiseAggregation].
 *
 * @property weight summed weight of the underlying dependencies.
 * @property typePairCount number of distinct `(source type, target type)` pairs contributing.
 * @property attributesBitmap union of the contributing dependencies' attribute bitmaps.
 */
data class AggregatedEdge(
    val fromIndex: Int,
    val toIndex: Int,
    val weight: Int,
    val typePairCount: Int,
    val attributesBitmap: Int,
)
