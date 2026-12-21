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

import io.hierograph.hierarchicalgraph.model.api.ICoreDependency
import io.hierograph.hierarchicalgraph.model.api.INode
import io.hierograph.hierarchicalgraph.model.api.IDependencySource

class HGCoreDependencyImpl(
    override val from: INode,
    override val to: INode,
    override val type: String,
    override val dependencySource: IDependencySource,
) : ICoreDependency {
    override var weight: Int = 1
    override var attributesBitmap: Int = 0

    override fun <T : Any> getDependencySource(clazz: Class<T>): T? =
        if (clazz.isInstance(dependencySource)) clazz.cast(dependencySource) else null
}
