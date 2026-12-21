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
package io.hierograph.hierarchicalgraph.model.internal

import io.hierograph.hierarchicalgraph.model.api.IAggregatedDependency
import io.hierograph.hierarchicalgraph.model.api.ICoreDependency
import io.hierograph.hierarchicalgraph.model.api.INode

class AggregatedDependencyImpl(
    override val from: INode,
    override val to: INode,
    override val coreDependencies: List<ICoreDependency>,
) : IAggregatedDependency {
    override val aggregatedWeight: Int = coreDependencies.sumOf { it.weight }
}
